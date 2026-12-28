package com.whereisit

import android.content.Context
import android.content.Intent
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.Settings
import android.util.Xml
import android.view.View
import androidx.core.content.FileProvider
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ReactShadowNode
import com.facebook.react.uimanager.ViewManager
import com.tom_roush.pdfbox.android.PDFBoxResourceLoader
import com.tom_roush.pdfbox.pdmodel.PDDocument
import com.tom_roush.pdfbox.text.PDFTextStripper
import java.io.File
import java.util.zip.ZipFile
import org.xmlpull.v1.XmlPullParser
import kotlin.concurrent.thread

// File types the app can search, with the type used to open them
private val TYPES =
    mapOf(
        "pdf" to "application/pdf",
        "docx" to "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "pptx" to "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "txt" to "text/plain")

// Very long text in one database row would crash loading
private const val MAX_CHARS = 500_000

// Lets another app read the file you tapped
class PdfProvider : FileProvider()

// Saves page text in a SQLite database inside the app
class PageStore(context: Context) : SQLiteOpenHelper(context, "whereisit.db", null, 1) {
  override fun onCreate(db: SQLiteDatabase) {
    db.execSQL("CREATE TABLE pages (file_name TEXT, page INTEGER, content TEXT)")
  }

  override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {}

  fun delete(name: String) {
    writableDatabase.delete("pages", "file_name = ?", arrayOf(name))
  }

  // Saving the same file path again replaces the old copy
  fun save(name: String, texts: List<String>) {
    val numbered = name.endsWith(".pdf", true) || name.endsWith(".pptx", true)
    val db = writableDatabase
    db.beginTransaction()
    try {
      db.delete("pages", "file_name = ?", arrayOf(name))
      texts.forEachIndexed { i, text ->
        val number = if (numbered) i + 1 else 0
        db.execSQL("INSERT INTO pages VALUES (?, ?, ?)", arrayOf<Any>(name, number, text))
      }
      db.setTransactionSuccessful()
    } finally {
      db.endTransaction()
    }
  }
}

// Reads the text of the files on the phone
class PdfTextModule(private val context: ReactApplicationContext) :
    ReactContextBaseJavaModule(context) {

  override fun getName() = "PdfText"

  private val store = PageStore(context)

  @Volatile private var current = ""

  @ReactMethod
  fun progress(promise: Promise) {
    promise.resolve(current)
  }

  private fun allowed() =
      Build.VERSION.SDK_INT >= 30 && Environment.isExternalStorageManager()

  @ReactMethod
  fun hasAccess(promise: Promise) {
    promise.resolve(allowed())
  }

  // Opens the "All files access" settings screen for this app
  @ReactMethod
  fun requestAccess() {
    if (Build.VERSION.SDK_INT >= 30) {
      context.startActivity(
          Intent(
                  Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
                  Uri.parse("package:" + context.packageName))
              .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
  }

  // Reads only new or changed files, and forgets deleted ones
  @ReactMethod
  fun scan(promise: Promise) {
    thread {
      try {
        check(allowed()) { "No storage access" }
        PDFBoxResourceLoader.init(context)
        val root = Environment.getExternalStorageDirectory()
        val seen = context.getSharedPreferences("scanned", Context.MODE_PRIVATE)
        val found = mutableSetOf<String>()
        var added = 0
        var failed = 0

        current = "Counting files..."
        val files = root.walkTopDown()
            .onEnter { it == root || (!it.name.startsWith(".") && it != File(root, "Android/data") && it != File(root, "Android/obb")) }
            .filter { it.isFile && it.extension.lowercase() in TYPES && !it.name.startsWith("~$") }
            .toList()

        files.forEach { file ->
              val name = file.relativeTo(root).path
              found.add(name)
              current = "${found.size} of ${files.size}: $name"
              val stamp = "${file.length()}:${file.lastModified()}"
              if (seen.getString(name, null) != stamp) {
                // Mark it first, so a file that freezes the scan is skipped next time
                seen.edit().putString(name, stamp).commit()
                try {
                  store.save(name, readFile(file))
                  added++
                } catch (e: Throwable) {
                  failed++
                }
              }
            }

        seen.all.keys.filter { it !in found }.forEach {
          store.delete(it)
          seen.edit().remove(it).apply()
        }

        val result = Arguments.createMap()
        result.putInt("total", found.size)
        result.putInt("added", added)
        result.putInt("failed", failed)
        promise.resolve(result)
      } catch (e: Throwable) {
        promise.reject("SCAN_ERROR", "Scan failed", e)
      }
    }
  }

  private fun readFile(file: File): List<String> =
      when (file.extension.lowercase()) {
        "pdf" -> PDDocument.load(file).use { readPages(it) }
        "docx" -> readDocx(file)
        "pptx" -> readPptx(file)
        else -> listOf(readText(file))
      }

  private fun readText(file: File): String =
      file.bufferedReader().use { reader ->
        val buffer = CharArray(MAX_CHARS)
        var length = 0
        while (length < MAX_CHARS) {
          val count = reader.read(buffer, length, MAX_CHARS - length)
          if (count < 0) break
          length += count
        }
        String(buffer, 0, length)
      }

  // DOCX and PPTX are zip files with XML inside
  private fun readDocx(file: File): List<String> =
      ZipFile(file).use { zip -> listOf(readXml(zip, "word/document.xml")) }

  private fun readPptx(file: File): List<String> =
      ZipFile(file).use { zip ->
        val slide = Regex("ppt/slides/slide(\\d+)\\.xml")
        val numbers =
            zip.entries().asSequence()
                .mapNotNull { slide.matchEntire(it.name)?.groupValues?.get(1)?.toInt() }
                .sorted()
                .toList()
        numbers.map { readXml(zip, "ppt/slides/slide$it.xml") }
      }

  // Collects the text tags, with a new line after each paragraph
  private fun readXml(zip: ZipFile, path: String): String {
    val entry = checkNotNull(zip.getEntry(path)) { "Missing $path" }
    val text = StringBuilder()
    zip.getInputStream(entry).use { input ->
      val parser = Xml.newPullParser()
      parser.setInput(input, null)
      var inText = false
      var event = parser.eventType
      while (event != XmlPullParser.END_DOCUMENT && text.length < MAX_CHARS) {
        when (event) {
          XmlPullParser.START_TAG ->
              when (parser.name.substringAfter(':')) {
                "t" -> inText = true
                "tab", "br" -> text.append(' ')
              }
          XmlPullParser.TEXT -> if (inText) text.append(parser.text)
          XmlPullParser.END_TAG ->
              when (parser.name.substringAfter(':')) {
                "t" -> inText = false
                "p" -> text.append('\n')
              }
        }
        event = parser.next()
      }
    }
    return text.toString().take(MAX_CHARS)
  }

  private fun readPages(document: PDDocument): List<String> {
    val stripper = PDFTextStripper()
    return (1..document.numberOfPages).map { page ->
      stripper.startPage = page
      stripper.endPage = page
      stripper.getText(document)
    }
  }

  @ReactMethod
  fun open(name: String, promise: Promise) {
    try {
      val file = File(Environment.getExternalStorageDirectory(), name)
      check(file.isFile) { "File not found" }
      val uri = FileProvider.getUriForFile(context, context.packageName + ".files", file)
      context.startActivity(
          Intent(Intent.ACTION_VIEW)
              .setDataAndType(uri, TYPES[file.extension.lowercase()] ?: "*/*")
              .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK))
      promise.resolve(null)
    } catch (e: Throwable) {
      promise.reject("OPEN_ERROR", "Could not open this file", e)
    }
  }

  @ReactMethod
  fun load(promise: Promise) {
    thread {
      try {
        val rows = Arguments.createArray()
        store.readableDatabase
            .rawQuery("SELECT file_name, page, content FROM pages", null)
            .use { c ->
              while (c.moveToNext()) {
                val row = Arguments.createMap()
                row.putString("file_name", c.getString(0))
                row.putInt("page", c.getInt(1))
                row.putString("text", c.getString(2))
                rows.pushMap(row)
              }
            }
        promise.resolve(rows)
      } catch (e: Throwable) {
        promise.reject("DB_ERROR", "Could not load saved files", e)
      }
    }
  }
}

class PdfTextPackage : ReactPackage {
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> =
      listOf(PdfTextModule(context))

  override fun createViewManagers(
      context: ReactApplicationContext
  ): List<ViewManager<View, ReactShadowNode<*>>> = emptyList()
}