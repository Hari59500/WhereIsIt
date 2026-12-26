package com.whereisit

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

// Reads the text of each PDF page on the phone
class PdfTextModule(private val context: ReactApplicationContext) :
    ReactContextBaseJavaModule(context) {

  override fun getName() = "PdfText"

  @ReactMethod
  fun extract(uri: String, promise: Promise) {
    thread {
      try {
        PDFBoxResourceLoader.init(context)
        val pages = Arguments.createArray()
        context.contentResolver.openInputStream(Uri.parse(uri))!!.use { input ->
          PDDocument.load(input).use { document ->
            val stripper = PDFTextStripper()
            for (page in 1..document.numberOfPages) {
              stripper.startPage = page
              stripper.endPage = page
              pages.pushString(stripper.getText(document))
            }
          }
        }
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
