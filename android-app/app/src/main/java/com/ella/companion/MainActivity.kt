package com.ella.companion

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.database.Cursor
import android.net.Uri
import android.os.Bundle
import android.provider.ContactsContract
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import org.json.JSONObject

class MainActivity : AppCompatActivity() {
    private lateinit var webView: WebView
    private var pendingCallback: String? = null
    private var pendingSearch = ""
    private var pendingWebPermissionRequest: PermissionRequest? = null

    private val contactsPermission = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) showMatchingContacts(pendingSearch)
        else sendCallback(pendingCallback, JSONObject().put("error", "Contacts permission was denied."))
    }

    private val microphonePermission = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        val request = pendingWebPermissionRequest
        pendingWebPermissionRequest = null
        if (request != null) {
            if (granted && isTrustedMicrophoneRequest(request)) {
                request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
            } else {
                request.deny()
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        webView = WebView(this)
        setContentView(webView)
        webView.settings.javaScriptEnabled = true
        webView.settings.domStorageEnabled = true
        webView.settings.mediaPlaybackRequiresUserGesture = true
        webView.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) {
                runOnUiThread {
                    if (!isTrustedMicrophoneRequest(request)) {
                        request.deny()
                        return@runOnUiThread
                    }

                    if (ContextCompat.checkSelfPermission(
                            this@MainActivity,
                            Manifest.permission.RECORD_AUDIO
                        ) == PackageManager.PERMISSION_GRANTED
                    ) {
                        request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
                    } else {
                        pendingWebPermissionRequest?.deny()
                        pendingWebPermissionRequest = request
                        microphonePermission.launch(Manifest.permission.RECORD_AUDIO)
                    }
                }
            }

            override fun onPermissionRequestCanceled(request: PermissionRequest) {
                if (pendingWebPermissionRequest == request) {
                    pendingWebPermissionRequest = null
                }
            }
        }
        webView.webViewClient = WebViewClient()
        webView.addJavascriptInterface(EllaPhoneBridge(), "EllaPhone")
        webView.loadUrl("https://ella-companion.vercel.app/companion/")
    }

    private fun isTrustedMicrophoneRequest(request: PermissionRequest): Boolean {
        val origin = request.origin
        return origin.scheme == "https" &&
            origin.host == "ella-companion.vercel.app" &&
            request.resources.isNotEmpty() &&
            request.resources.all { it == PermissionRequest.RESOURCE_AUDIO_CAPTURE }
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
        fun dial(number: String) {
            runOnUiThread {
                val clean = number.trim()
                if (clean.isBlank()) return@runOnUiThread
                startActivity(Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + Uri.encode(clean))))
            }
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

    override fun onDestroy() {
        pendingWebPermissionRequest?.deny()
        pendingWebPermissionRequest = null
        if (::webView.isInitialized) {
            webView.stopLoading()
            webView.destroy()
        }
        super.onDestroy()
    }
}
