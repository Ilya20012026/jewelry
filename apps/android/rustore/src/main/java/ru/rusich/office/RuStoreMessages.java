package ru.rusich.office;

import ru.rustore.sdk.pushclient.messaging.model.RemoteMessage;
import ru.rustore.sdk.pushclient.messaging.service.RuStoreMessagingService;

public final class RuStoreMessages extends RuStoreMessagingService {
    @Override public void onMessageReceived(RemoteMessage message) {
        if (!((RuStoreApplication) getApplication()).isLinked() || message.getData() == null) return;
        String kind = message.getData().get("kind");
        if (!"test".equals(kind) && !"notification".equals(kind)) return;
        String route = message.getData().get("route");
        MainActivity.postNotification(this, MainActivity.validRoute(route) ? route : null, "test".equals(kind));
    }
}
