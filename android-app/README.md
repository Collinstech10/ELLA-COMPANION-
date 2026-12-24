# Ella Companion for Android

This is the native Android shell for Ella Companion. It loads the existing private companion UI and exposes narrowly scoped Android capabilities to it.

## Current native capabilities
- Android contacts lookup after the user grants `READ_CONTACTS`.
- Contact selection is shown in a native Android dialog; only the selected name and number are returned to the web UI.
- Calling uses Android's `ACTION_DIAL`. The native dialer opens with the selected number; the user reviews and taps Call.
- No `CALL_PHONE` permission is requested and Ella cannot silently place calls.

## Build
Open the `android-app` folder in Android Studio (Giraffe or newer), allow Gradle sync, then build the debug APK.

Package: `com.ella.companion`

## JavaScript bridge
The hosted companion page runs in this WebView and can call:
```js
EllaPhone.chooseContact("Fery", "onEllaContactPicked");
EllaPhone.dial("+234...");
```
The callback receives `{name, number}`, `{cancelled:true}`, or `{error:"..."}`.

## Security notes
- Contacts are queried on-device and are not uploaded or synchronized in bulk.
- The web page only receives the contact the user explicitly selects.
- Dialing is always handed to the Android dialer for final user confirmation.
- Use HTTPS for the hosted companion page and WSS for the desktop bridge.
