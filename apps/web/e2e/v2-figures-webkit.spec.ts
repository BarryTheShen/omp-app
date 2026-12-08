import { realTest } from "./real-omp";
import { defineFigureChecks } from "./v2-figures-checks";

// The desktop window's engine, and Safari's.
realTest.use({ browserName: "webkit", channel: "" });
defineFigureChecks("webkit");
