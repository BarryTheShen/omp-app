import { realTest } from "./real-omp";
import { definePlaces } from "./v2-places-checks";

/** Back and forward between the places in WebKit, the engine of an iPhone, an iPad and the desktop window. */
realTest.use({ browserName: "webkit", channel: "" });
definePlaces("WebKit");
