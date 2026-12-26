package com.shiguang.notes;

import com.getcapacitor.BridgeActivity;
import android.os.Bundle;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(NoteImageExportPlugin.class);
        registerPlugin(NoteBackupPlugin.class);
        registerPlugin(NoteSystemBars.class);
        super.onCreate(savedInstanceState);
    }
}
