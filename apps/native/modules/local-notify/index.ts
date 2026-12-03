/** The app's local notifications (`ios/LocalNotifyModule.swift`): no push, no entitlement. */
import { requireNativeModule } from "expo";

interface LocalNotifyModule {
  /** Asks once to show notifications; answers whether they may show. */
  requestPermission(): Promise<boolean>;
  /** Shows a notification now; a newer one with the same id replaces it. A tap opens `link`. */
  notify(id: string, title: string, body: string, link: string | null): Promise<void>;
}

export const LocalNotify = requireNativeModule<LocalNotifyModule>("LocalNotify");
