package ru.rusich.office;

import android.app.Application;
import java.util.function.Consumer;
import ru.rustore.sdk.pushclient.RuStorePushClient;

public final class RuStoreApplication extends Application implements MainActivity.PushProvider {
    @Override public void requestToken(Consumer<String> reply) {
        if (!RuStorePushClient.INSTANCE.isInitialized()) { reply.accept(null); return; }
        RuStorePushClient.INSTANCE.getToken()
            .addOnSuccessListener(reply::accept)
            .addOnFailureListener(error -> reply.accept(null));
    }

    @Override public void setLinked(boolean linked) {
        getSharedPreferences("rusich-push", MODE_PRIVATE).edit().putBoolean("linked", linked).apply();
    }

    @Override public boolean isLinked() {
        return getSharedPreferences("rusich-push", MODE_PRIVATE).getBoolean("linked", false);
    }
}
