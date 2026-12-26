package com.shiguang.notes;

import android.app.Activity;
import android.content.Intent;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.UriPermission;
import android.database.Cursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.DocumentsContract;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.JSArray;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.io.OutputStream;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

/** Write only to a document explicitly selected by the user. */
@CapacitorPlugin(name = "NoteBackup")
public class NoteBackupPlugin extends Plugin {
    private OutputStream stream;
    private final Map<String, Uri> documents = new LinkedHashMap<>();
    private static final int BLOCK = 192 * 1024;

    @PluginMethod
    public void begin(PluginCall call) {
        String name = call.getString("filename", "");
        if (!name.matches("时光记事_[0-9_-]+(?:缺图_)?[0-9]+\\.sgnote") || stream != null) {
            call.reject("Cannot start backup");
            return;
        }
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("application/octet-stream");
        intent.putExtra(Intent.EXTRA_TITLE, name);
        startActivityForResult(call, intent, "documentSelected");
    }

    @ActivityCallback
    private void documentSelected(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || data == null || data.getData() == null) {
            call.resolve(new JSObject().put("cancelled", true));
            return;
        }
        try {
            stream = getContext().getContentResolver().openOutputStream(data.getData(), "wt");
            if (stream == null) throw new IOException("Unavailable document");
            try {
                getContext().getContentResolver().takePersistableUriPermission(data.getData(), Intent.FLAG_GRANT_READ_URI_PERMISSION);
            } catch (SecurityException ignored) {
                // Some providers grant access only while the picker activity is alive.
            }
            call.resolve(new JSObject().put("cancelled", false));
        } catch (Exception error) {
            call.reject("Cannot create backup", error);
        }
    }

    @PluginMethod
    public void scan(PluginCall call) {
        getBridge().execute(() -> listBackups(call, null));
    }

    @PluginMethod
    public void folder(PluginCall call) {
        startActivityForResult(call, new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE), "folderSelected");
    }

    @ActivityCallback
    private void folderSelected(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || data == null || data.getData() == null) {
            call.resolve(new JSObject().put("cancelled", true));
            return;
        }
        getBridge().execute(() -> listBackups(call, data.getData()));
    }

    // Only expose opaque handles for matching documents, never accept a caller-supplied URI.
    private void listBackups(PluginCall call, Uri folder) {
        ContentResolver resolver = getContext().getContentResolver();
        Map<String, JSObject> matches = new LinkedHashMap<>();
        documents.clear();
        if (folder == null) {
            for (UriPermission grant : resolver.getPersistedUriPermissions()) {
                if (!grant.isReadPermission()) continue;
                Uri uri = grant.getUri();
                try (Cursor c = resolver.query(uri, new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE}, null, null, null)) {
                    if (c != null && c.moveToFirst()) add(matches, uri, c.getString(0), c.getLong(1));
                } catch (RuntimeException ignored) { /* Document was moved or deleted. */ }
            }
        }
        boolean indexed = folder == null;
        Uri collection = indexed ? MediaStore.Files.getContentUri("external")
            : DocumentsContract.buildChildDocumentsUriUsingTree(folder, DocumentsContract.getTreeDocumentId(folder));
        String[] columns = { indexed ? MediaStore.Files.FileColumns._ID : DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE };
        try (Cursor c = resolver.query(collection, columns, indexed ? "_display_name LIKE ?" : null,
                indexed ? new String[]{"%.sgnote"} : null, indexed ? "date_modified DESC" : null)) {
            while (c != null && c.moveToNext()) {
                Uri uri = indexed ? ContentUris.withAppendedId(collection, c.getLong(0))
                    : DocumentsContract.buildDocumentUriUsingTree(folder, c.getString(0));
                add(matches, uri, c.getString(1), c.getLong(2));
            }
        } catch (RuntimeException error) {
            if (!indexed) { call.reject("Folder unavailable"); return; }
        }
        JSArray files = new JSArray();
        for (JSObject item : matches.values()) files.put(item);
        call.resolve(new JSObject().put("files", files));
    }

    private void add(Map<String, JSObject> matches, Uri uri, String name, long size) {
        if (name == null || !name.toLowerCase(java.util.Locale.ROOT).endsWith(".sgnote") || size < 16) return;
        String key = name + "/" + size;
        if (matches.containsKey(key)) return;
        String id = UUID.randomUUID().toString();
        documents.put(id, uri);
        matches.put(key, new JSObject().put("id", id).put("name", name).put("size", size));
    }

    @PluginMethod
    public void read(PluginCall call) {
        Uri uri = documents.get(call.getString("id"));
        long offset = call.getData().optLong("offset", -1);
        int length = call.getInt("length", 0);
        if (uri == null || offset < 0 || length <= 0 || length > BLOCK) {
            call.reject("Invalid file range");
            return;
        }
        try (ParcelFileDescriptor fd = getContext().getContentResolver().openFileDescriptor(uri, "r");
             ParcelFileDescriptor.AutoCloseInputStream input = new ParcelFileDescriptor.AutoCloseInputStream(fd)) {
            input.getChannel().position(offset);
            byte[] buffer = new byte[length];
            int done = 0;
            while (done < length) {
                int count = input.read(buffer, done, length - done);
                if (count <= 0) throw new IOException("Incomplete read");
                done += count;
            }
            call.resolve(new JSObject().put("data", Base64.encodeToString(buffer, Base64.NO_WRAP)));
        } catch (Exception error) {
            call.reject("Cannot read backup", error);
        }
    }

    @PluginMethod
    public void append(PluginCall call) {
        String data = call.getString("data", "");
        if (stream == null || data.length() > 262144) {
            call.reject("Invalid backup block");
            return;
        }
        try {
            stream.write(Base64.decode(data, Base64.DEFAULT));
            call.resolve();
        } catch (Exception error) {
            call.reject("Cannot write backup", error);
        }
    }

    @PluginMethod
    public void close(PluginCall call) {
        try {
            if (stream != null) stream.close();
            call.resolve();
        } catch (IOException error) {
            call.reject("Cannot finish backup", error);
        } finally {
            stream = null;
        }
    }

    @Override
    protected void handleOnDestroy() {
        try {
            if (stream != null) stream.close();
        } catch (IOException ignored) {
            // Interrupted documents have no index and will fail import validation.
        }
        stream = null;
    }
}
