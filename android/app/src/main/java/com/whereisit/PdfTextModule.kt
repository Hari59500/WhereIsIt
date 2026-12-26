package com.whereisit

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import android.net.Uri
import android.view.View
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
import kotlin.concurrent.thread

// Saves page text in a SQLite database inside the app
class PageStore(context: Context) : SQLiteOpenHelper(context, "whereisit.db", null, 1) {
  override fun onCreate(db: SQLiteDatabase) {
    db.execSQL("CREATE TABLE pages (file_name TEXT, page INTEGER, content TEXT)")
  }

  override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {}

  // Adding the same file name again replaces the old copy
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