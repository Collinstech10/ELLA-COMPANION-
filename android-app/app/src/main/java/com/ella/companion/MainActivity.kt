package com.ella.companion

import android.Manifest
import android.content.Intent
import android.speech.RecognizerIntent
import android.content.pm.PackageManager
import android.database.Cursor
import android.net.Uri
import android.os.Bundle
import android.provider.ContactsContract
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import org.json.JSONObject

class MainActivity : AppCompatActivity() {
    private lateinit var webView: WebView
    private var pendingCallback: String? = null
    private var pendingSearch = ""
    private var pendingVoiceCallback: String? = null


    private val voicePermission = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) launchVoiceRecognizer()
        else sendCallback(pendingVoiceCallback, JSONObject().put("error", "Microphone permission was denied."))
    }

    private val voiceResult = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val spoken = result.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)?.firstOrNull()
        if (result.resultCode == RESULT_OK && !spoken.isNullOrBlank()) {
            sendCallback(pendingVoiceCallback, JSONObject().put("text", spoken))
        } else {
            sendCallback(pendingVoiceCallback, JSONObject().put("cancelled", true))
        }
    }

    private val contactsPermission = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) showMatchingContacts(pendingSearch)
        else sendCallback(pendingCallback, JSONObject().put("error", "Contacts permission was denied."))
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        webView = WebView(this)
        setContentView(webView)
        webView.settings.javaScriptEnabled = true
        webView.settings.domStorageEnabled = true
        webView.settings.mediaPlaybackRequiresUserGesture = true
        webView.webChromeClient = WebChromeClient()
        webView.webViewClient = WebViewClient()
        webView.addJavascriptInterface(EllaPhoneBridge(), "EllaPhone")
        webView.loadUrl("https://ella-companion.vercel.app/companion/")
    }

    inner class EllaPhoneBridge {
        @JavascriptInterface
        fun version(): String = "1"

        @JavascriptInterface
        fun chooseContact(search: String, callback: String) {
            runOnUiThread {
                pendingCallback = callback
                pendingSearch = search.trim()
                if (ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.READ_CONTACTS)
                    == PackageManager.PERMISSION_GRANTED) {
                    showMatchingContacts(pendingSearch)
                } else {
                    contactsPermission.launch(Manifest.permission.READ_CONTACTS)
                }
            }
        }

        @JavascriptInterface
        fun startVoiceRecognition(callback: String) {
            runOnUiThread {
                pendingVoiceCallback = callback
                if (ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.RECORD_AUDIO)
                    == PackageManager.PERMISSION_GRANTED) {
                    launchVoiceRecognizer()
                } else {
                    voicePermission.launch(Manifest.permission.RECORD_AUDIO)
                }
            }
        }

        @JavascriptInterface
        fun dial(number: String) {
            runOnUiThread {
                val clean = number.trim()
                if (clean.isBlank()) return@runOnUiThread
                startActivity(Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + Uri.encode(clean))))
            }
        }
    }


    private fun launchVoiceRecognizer() {
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-US")
            putExtra(RecognizerIntent.EXTRA_PROMPT, "Talk to Ella")
            putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
        }
        try {
            voiceResult.launch(intent)
        } catch (_: Exception) {
            sendCallback(pendingVoiceCallback, JSONObject().put("error", "Speech recognition is unavailable on this device."))
        }
    }

    private data class ContactEntry(val name: String, val number: String)

    private fun showMatchingContacts(search: String) {
        val contacts = readContacts(search)
        if (contacts.isEmpty()) {
            sendCallback(pendingCallback, JSONObject().put("error", "No matching phone contact was found."))
            return
        }
        val labels = contacts.map { "${it.name}  ·  ${it.number}" }.toTypedArray()
        AlertDialog.Builder(this)
            .setTitle(if (search.isBlank()) "Choose a contact" else "Choose contact")
            .setItems(labels) { _, index ->
                val selected = contacts[index]
                sendCallback(pendingCallback, JSONObject()
                    .put("name", selected.name)
                    .put("number", selected.number))
            }
            .setOnCancelListener { sendCallback(pendingCallback, JSONObject().put("cancelled", true)) }
            .show()
    }

    private fun readContacts(search: String): List<ContactEntry> {
        val found = linkedMapOf<String, ContactEntry>()
        val uri = ContactsContract.CommonDataKinds.Phone.CONTENT_URI
        val projection = arrayOf(
            ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
            ContactsContract.CommonDataKinds.Phone.NUMBER
        )
        val selection = if (search.isBlank()) null else
            "${ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME} LIKE ?"
        val args = if (search.isBlank()) null else arrayOf("%$search%")
        val cursor: Cursor? = contentResolver.query(uri, projection, selection, args,
            ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME + " COLLATE NOCASE ASC")
        cursor?.use {
            val nameCol = it.getColumnIndexOrThrow(ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME)
            val numberCol = it.getColumnIndexOrThrow(ContactsContract.CommonDataKinds.Phone.NUMBER)
            while (it.moveToNext() && found.size < 60) {
                val name = it.getString(nameCol) ?: continue
                val number = it.getString(numberCol) ?: continue
                found.putIfAbsent("$name|$number", ContactEntry(name, number))
            }
        }
        return found.values.toList()
    }

    private fun sendCallback(callback: String?, value: JSONObject) {
        if (callback.isNullOrBlank() || !callback.matches(Regex("[A-Za-z_$][A-Za-z0-9_$]*"))) return
        val encoded = JSONObject.quote(value.toString())
        webView.post { webView.evaluateJavascript("window.$callback && window.$callback(JSON.parse($encoded));", null) }
    }

    override fun onBackPressed() {
        if (::webView.isInitialized && webView.canGoBack()) webView.goBack() else super.onBackPressed()
    }
}
