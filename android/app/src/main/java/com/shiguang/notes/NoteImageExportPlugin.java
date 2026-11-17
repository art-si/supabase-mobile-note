package com.shiguang.notes;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.OutputStream;

/** Saves only app-generated PNGs. Android 10+ needs no broad storage/photo permission. */
@CapacitorPlugin(name = "NoteImageExport")
public class NoteImageExportPlugin extends Plugin {
    private byte[] imageBytes(PluginCall call) throws Exception {
        String data = call.getString("dataUrl", "");
        if (!data.startsWith("data:image/png;base64,") || data.length() > 48 * 1024 * 1024) throw new Exception("Invalid PNG");
        byte[] bytes = Base64.decode(data.substring(data.indexOf(',') + 1), Base64.DEFAULT);
        if (bytes.length < 8 || bytes[0] != (byte) 0x89 || bytes[1] != 0x50 || bytes[2] != 0x4e || bytes[3] != 0x47) throw new Exception("Invalid PNG");
        return bytes;
    }

    @PluginMethod
    public void save(PluginCall call) {
        String filename = call.getString("filename", "");
        if (!filename.matches("[\\p{L}\\p{N}_-]{1,120}\\.png")) { call.reject("Invalid filename"); return; }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType("image/png");
            intent.putExtra(Intent.EXTRA_TITLE, filename);
            startActivityForResult(call, intent, "saveDocumentResult");
            return;
        }
        ContentResolver resolver = getContext().getContentResolver();
        Uri uri = null;
        try {
            byte[] bytes = imageBytes(call);
            ContentValues values = new ContentValues();
            values.put(MediaStore.Images.Media.DISPLAY_NAME, filename);
            values.put(MediaStore.Images.Media.MIME_TYPE, "image/png");
            values.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/时光记事");
            values.put(MediaStore.Images.Media.IS_PENDING, 1);
            uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
            if (uri == null) throw new Exception("Image destination unavailable");
            write(resolver, uri, bytes);
            ContentValues published = new ContentValues();
            published.put(MediaStore.Images.Media.IS_PENDING, 0);
            if (resolver.update(uri, published, null, null) != 1) throw new Exception("Could not publish image");
            call.resolve(new JSObject().put("destination", "album"));
        } catch (Exception error) {
            if (uri != null) resolver.delete(uri, null, null);
            call.reject("Unable to save image", error);
        }
    }

    private void write(ContentResolver resolver, Uri uri, byte[] bytes) throws Exception {
        try (OutputStream stream = resolver.openOutputStream(uri)) {
            if (stream == null) throw new Exception("Image destination unavailable");
            stream.write(bytes);
        }
    }

    @ActivityCallback
    private void saveDocumentResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            call.reject("Save cancelled", "CANCELLED");
            return;
        }
        Uri uri = result.getData().getData();
        try {
            write(getContext().getContentResolver(), uri, imageBytes(call));
            call.resolve(new JSObject().put("destination", "file"));
        } catch (Exception error) {
            try { getContext().getContentResolver().delete(uri, null, null); } catch (Exception ignored) { /* Best-effort remove the incomplete new document. */ }
            call.reject("Unable to save image", error);
        }
    }
}
