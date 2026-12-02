import { registerRootComponent } from "expo";

// Errors and crashes are recorded and reported first of all, so nothing that fails while the app starts goes unseen.
import "./src/diagnostics";
// The background check's task is defined before anything else runs: iOS may start the app for it alone.
import "./src/backgroundCheck";
// The theme kept on the phone, in place before any screen makes its styles.
import "./src/themeBoot";
import App from "./App";

// registerRootComponent calls AppRegistry.registerComponent('main', () => App);
// It also ensures that whether you load the app in Expo Go or in a native build,
// the environment is set up appropriately
registerRootComponent(App);
