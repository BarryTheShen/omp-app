/** Where the app takes its updates over the air from (`ios/UpdateSourceModule.swift`): the paired server. */
import { requireNativeModule } from "expo";

interface UpdateSourceModule {
  /** The update address this launch uses (the paired server's), or null when the app is not paired. */
  manifestURL(): string | null;
}

export const UpdateSource = requireNativeModule<UpdateSourceModule>("UpdateSource");
