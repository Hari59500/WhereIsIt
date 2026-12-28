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
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import java.util.zip.ZipFile
import org.xmlpull.v1.XmlPullParser
import kotlin.concurrent.thread

// File types the app can search, with the type used to open them
private val TYPES =
    mapOf(
        "pdf" to "application/pdf",
        "docx" to "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "pptx" to "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "xlsx" to "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "txt" to "text/plain",
        "csv" to "text/csv") +
        // Read and opened as plain text
        listOf(
                "md", "json", "java", "kt", "js", "jsx", "ts", "tsx", "py", "c", "cpp", "h",
                "sql", "html", "css")
            .associateWith { "text/plain" }

// Files read at the same time. More is not always faster, and uses more memory
private const val WORKERS = 2

// Very long text in one database row would crash loading
private const val MAX_CHARS = 500_000

// Lets another app read the file you tapped
class PdfProvider : FileProvider()

// Saves file text in SQLite, with a full-text index for fast search
class PageStore(context: Context) : SQLiteOpenHelper(context, "whereisit.db", null, 2) {
  override fun onCreate(db: SQLiteDatabase) {
    db.execSQL("CREATE TABLE pages (id INTEGER PRIMARY KEY, file_name TEXT, page INTEGER)")
    db.execSQL("CREATE INDEX pages_file ON pages (file_name)")
    db.execSQL("CREATE VIRTUAL TABLE words USING fts4(content, tokenize=unicode61)")
  }

  // Moves already scanned text into the new tables, so nothing is scanned again
  override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
    db.execSQL("ALTER TABLE pages RENAME TO old_pages")
    onCreate(db)
    db.execSQL("INSERT INTO pages SELECT rowid, file_name, page FROM old_pages")
    db.execSQL("INSERT INTO words (docid, content) SELECT rowid, content FROM old_pages")
    db.execSQL("DROP TABLE old_pages")
  }

  private fun remove(db: SQLiteDatabase, name: String) {
    db.execSQL(
        "DELETE FROM words WHERE docid IN (SELECT id FROM pages WHERE file_name = ?)",
        arrayOf<Any>(name))
    db.delete("pages", "file_name = ?", arrayOf(name))
  }

  private fun inTransaction(work: (SQLiteDatabase) -> Unit) {
    val db = writableDatabase
    db.beginTransaction()
    try {
      work(db)
      db.setTransactionSuccessful()
    } finally {
      db.endTransaction()
    }
  }

  fun delete(name: String) = inTransaction { remove(it, name) }

  fun save(name: String, texts: List<String>) {
    val numbered = listOf(".pdf", ".pptx", ".xlsx").any { name.endsWith(it, true) }
    inTransaction { db ->
      remove(db, name)
      val insert = db.compileStatement("INSERT INTO pages (file_name, page) VALUES (?, ?)")
      texts.forEachIndexed { i, text ->
        insert.bindString(1, name)
        insert.bindLong(2, if (numbered) i + 1L else 0L)
        val id = insert.executeInsert()
        db.execSQL("INSERT INTO words (docid, content) VALUES (?, ?)", arrayOf<Any>(id, text))
      }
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
        val added = AtomicInteger()
        val failed = AtomicInteger()
        val started = AtomicInteger()

        current = "Counting files..."
        val files = root.walkTopDown()
            .onEnter { it == root || (!it.name.startsWith(".") && it != File(root, "Android/data") && it != File(root, "Android/obb")) }
            .filter { it.isFile && it.extension.lowercase() in TYPES && !it.name.startsWith("~$") }
            .toList()

        val found = files.map { it.relativeTo(root).path }.toSet()

        val pool = Executors.newFixedThreadPool(WORKERS)
        files.forEach { file ->
          pool.execute {
            try {
              val name = file.relativeTo(root).path
              current = "${started.incrementAndGet()} of ${files.size}: $name"
              val stamp = "${file.length()}:${file.lastModified()}"
              if (seen.getString(name, null) != stamp) {
                // Mark it first, so a file that freezes the scan is skipped next time
                seen.edit().putString(name, stamp).commit()
                store.save(name, readFile(file))
                added.incrementAndGet()
              }
            } catch (e: Throwable) {
              failed.incrementAndGet()
            }
          }
        }
        pool.shutdown()
        pool.awaitTermination(1, TimeUnit.DAYS)

        seen.all.keys.filter { it !in found }.forEach {
          store.delete(it)
          seen.edit().remove(it).apply()
        }

        val result = Arguments.createMap()
        result.putInt("total", found.size)
        result.putInt("added", added.get())
        result.putInt("failed", failed.get())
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
        "xlsx" -> readXlsx(file)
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

  // One entry for each sheet. Words are stored once and cells point to them
  private fun readXlsx(file: File): List<String> =
      ZipFile(file).use { zip ->
        val shared = readShared(zip)
        val sheet = Regex("xl/worksheets/sheet(\\d+)\\.xml")
        zip.entries().asSequence()
            .mapNotNull { sheet.matchEntire(it.name)?.groupValues?.get(1)?.toInt() }
            .sorted()
            .toList()
            .map { readSheet(zip, "xl/worksheets/sheet$it.xml", shared) }
      }

  private fun readShared(zip: ZipFile): List<String> {
    val entry = zip.getEntry("xl/sharedStrings.xml") ?: return emptyList()
    val words = mutableListOf<String>()
    zip.getInputStream(entry).use { input ->
      val parser = Xml.newPullParser()
      parser.setInput(input, null)
      val word = StringBuilder()
      var inText = false
      var event = parser.eventType
      while (event != XmlPullParser.END_DOCUMENT) {
        when (event) {
          XmlPullParser.START_TAG ->
              if (parser.name.substringAfter(':') == "t") inText = true
          XmlPullParser.TEXT -> if (inText) word.append(parser.text)
          XmlPullParser.END_TAG ->
              when (parser.name.substringAfter(':')) {
                "t" -> inText = false
                "si" -> {
                  words.add(word.toString())
                  word.clear()
                }
              }
        }
        event = parser.next()
      }
    }
    return words
  }

  private fun readSheet(zip: ZipFile, path: String, shared: List<String>): String {
    val text = StringBuilder()
    zip.getInputStream(zip.getEntry(path)).use { input ->
      val parser = Xml.newPullParser()
      parser.setInput(input, null)
      var type = ""
      var inValue = false
      val value = StringBuilder()
      var event = parser.eventType
      while (event != XmlPullParser.END_DOCUMENT && text.length < MAX_CHARS) {
        when (event) {
          XmlPullParser.START_TAG ->
              when (parser.name.substringAfter(':')) {
                "c" -> {
                  type = parser.getAttributeValue(null, "t") ?: ""
                  value.clear()
                }
                "v", "t" -> inValue = true
              }
          XmlPullParser.TEXT -> if (inValue) value.append(parser.text)
          XmlPullParser.END_TAG ->
              when (parser.name.substringAfter(':')) {
                "v", "t" -> inValue = false
                "c" -> {
                  val cell =
                      if (type == "s") {
                        value.toString().toIntOrNull()?.let { shared.getOrNull(it) } ?: ""
                      } else {
                        value.toString()
                      }
                  if (cell.isNotEmpty()) text.append(cell).append(' ')
                }
                "row" -> text.append('\n')
              }
        }
        event = parser.next()
      }
    }
    return text.toString().take(MAX_CHARS)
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

  // Full-text search: finds whole words, or words that start with the query
  @ReactMethod
  fun search(query: String, exact: Boolean, promise: Promise) {
    thread {
      try {
        val phrase = query.replace(Regex("[\"*^]"), " ").trim()
        val match = if (exact) "\"$phrase\"" else "\"$phrase*\""
        val rows = Arguments.createArray()
        store.readableDatabase
            .rawQuery(
                "SELECT p.file_name, p.page, snippet(words, '', '', '', 0, 20) " +
                    "FROM words JOIN pages p ON p.id = words.docid " +
                    "WHERE words MATCH ? ORDER BY p.file_name, p.page LIMIT 2000",
                arrayOf(match))
            .use { c ->
              while (c.moveToNext()) {
                val row = Arguments.createMap()
                row.putString("file_name", c.getString(0))
                row.putInt("page", c.getInt(1))
                row.putString("snippet", c.getString(2))
                rows.pushMap(row)
              }
            }
        promise.resolve(rows)
      } catch (e: Throwable) {
        promise.reject("SEARCH_ERROR", "Search failed", e)
      }
    }
  }

  // Numbers shown on the home screen
  @ReactMethod
  fun stats(promise: Promise) {
    thread {
      try {
        var files = 0
        val counts = mutableMapOf<String, Int>()
        store.readableDatabase
            .rawQuery("SELECT DISTINCT file_name FROM pages", null)
            .use { c ->
              while (c.moveToNext()) {
                val ext = c.getString(0).substringAfterLast('.').lowercase()
                counts[ext] = (counts[ext] ?: 0) + 1
                files++
              }
            }
        val types = Arguments.createMap()
        counts.forEach { (ext, count) -> types.putInt(ext, count) }
        val result = Arguments.createMap()
        result.putInt("files", files)
        result.putMap("types", types)
        promise.resolve(result)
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