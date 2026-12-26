package com.whereisit

import android.content.Context
import android.content.Intent
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.Settings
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
import kotlin.concurrent.thread

// Lets a PDF viewer app read the file you tapped
class PdfProvider : FileProvider()

// Saves page text in a SQLite database inside the app
class PageStore(context: Context) : SQLiteOpenHelper(context, "whereisit.db", null, 1) {
  override fun onCreate(db: SQLiteDatabase) {
    db.execSQL("CREATE TABLE pages (file_name TEXT, page INTEGER, content TEXT)")
  }

  override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {}

  // Adding the same file name again replaces the old copy
  fun delete(name: String) {
    writableDatabase.delete("pages", "file_name = ?", arrayOf(name))
  }

  fun save(name: String, texts: List<String>) {
    val db = writableDatabase
    db.beginTransaction()
    try {
      db.delete("pages", "file_name = ?", arrayOf(name))
      texts.forEachIndexed { i, text ->
        db.execSQL("INSERT INTO pages VALUES (?, ?, ?)", arrayOf<Any>(name, i + 1, text))
      }
      db.setTransactionSuccessful()
    } finally {
      db.endTransaction()
    }
  }
}

// Reads the text of each PDF page on the phone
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

  // Reads only new or changed PDFs, and forgets deleted ones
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

        root.walkTopDown()
            .onEnter { it == root || (!it.name.startsWith(".") && it != File(root, "Android/data") && it != File(root, "Android/obb")) }
            .filter { it.isFile && it.extension.equals("pdf", ignoreCase = true) }
            .forEach { file ->
              val name = file.relativeTo(root).path
              found.add(name)
              current = "File ${found.size}: $name"
              val stamp = "${file.length()}:${file.lastModified()}"
              if (seen.getString(name, null) != stamp) {
                try {
                  val texts = PDDocument.load(file).use { readPages(it) }
                  store.delete(file.name) // copy added earlier with "Add PDF"
                  store.save(name, texts)
                  added++
                } catch (e: Throwable) {
                  failed++
                }
                seen.edit().putString(name, stamp).apply()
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
              .setDataAndType(uri, "application/pdf")
              .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK))
      promise.resolve(null)
    } catch (e: Throwable) {
      promise.reject("OPEN_ERROR", "Could not open this PDF", e)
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
        promise.reject("DB_ERROR", "Could not load saved PDFs", e)
      }
    }
  }

  @ReactMethod
  fun extract(uri: String, name: String, promise: Promise) {
    thread {
      try {
        PDFBoxResourceLoader.init(context)
        val texts = mutableListOf<String>()
        context.contentResolver.openInputStream(Uri.parse(uri))!!.use { input ->
          PDDocument.load(input).use { document ->
            val stripper = PDFTextStripper()
            for (page in 1..document.numberOfPages) {
              stripper.startPage = page
              stripper.endPage = page
              texts.add(stripper.getText(document))
            }
          }
        }
        store.save(name, texts)
        val pages = Arguments.createArray()
        texts.forEach { pages.pushString(it) }
        promise.resolve(pages)
      } catch (e: Throwable) {
        promise.reject("PDF_ERROR", "Could not read this PDF", e)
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