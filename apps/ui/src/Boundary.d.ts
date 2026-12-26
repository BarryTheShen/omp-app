import { Component, type ComponentType, type ReactNode } from "react";
import { type AppPage } from "./reloadKeepsChat";
interface BoundaryProps {
    readonly children: ReactNode;
    /** A page over the app (Settings): its words show over the app too, and Close takes them away. */
    readonly onClose?: () => void;
    /** All of the app: only loading it again is left. */
    readonly whole?: boolean;
    /** The page it is around, open again after a reload for its part. */
    readonly page?: AppPage;
}
interface BoundaryState {
    readonly failed: boolean;
    readonly reloading: boolean;
}
/**
 * Around each part of the app: one that fails to draw, or whose script did not load, says so in its own place, and the
 * chats beside it go on. Without one React takes the whole app off the page: a PDF opened on a dead line left it white,
 * with every chat, box and recording gone (until 2026-12-24). React reports what failed to the console, and that goes
 * to the app's debug log.
 *
 * A part whose script the browser remembers as lost comes with no Try again (`PartLost`): the app is loaded again for it,
 * in the same place, unless that would cut something off.
 */
export declare class Boundary extends Component<BoundaryProps, BoundaryState> {
    state: BoundaryState;
    static getDerivedStateFromError(): Partial<BoundaryState>;
    componentDidCatch(why: unknown): void;
    render(): ReactNode;
}
/** A part drawn within a boundary of its own. */
export declare function bounded<P extends object>(Part: ComponentType<P>): (props: P) => ReactNode;
export {};
