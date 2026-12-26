import { type ReactNode } from "react";
export declare function Widget({ source, libs, reserved, title, streaming, }: {
    source: string;
    /** The fence's `libs="…"`: put into the frame before the widget's document (`widgetLibs.ts`). */
    libs?: readonly string[];
    reserved: number;
    title: string;
    streaming: boolean;
}): ReactNode;
