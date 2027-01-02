import { Component, type ComponentType, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { PartLost } from "./parts";
import { type AppPage, reloadForPart, reloadKeepingChat } from "./reloadKeepsChat";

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
export class Boundary extends Component<BoundaryProps, BoundaryState> {
  override state: BoundaryState = { failed: false, reloading: false };

  static getDerivedStateFromError(): Partial<BoundaryState> {
    return { failed: true };
  }

  override componentDidCatch(why: unknown): void {
    if (why instanceof PartLost && why.remembered && reloadForPart(this.props.page ?? null))
      this.setState({ reloading: true });
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    // The page says that it reloads.
    if (this.state.reloading) return null;
    const { onClose, whole = false } = this.props;
    const words = (
      <div
        role="alert"
        className="flex flex-col items-center justify-center gap-3 p-4 text-center text-sm text-t2"
      >
        <p>{whole ? "Could not display the app." : "Could not display this section."}</p>
        <div className="flex flex-wrap justify-center gap-2">
          {!whole && (
            <Button size="sm" onClick={() => this.setState({ failed: false })}>
              Try again
            </Button>
          )}
          <Button size="sm" variant={whole ? "default" : "secondary"} onClick={reloadKeepingChat}>
            Reload the app
          </Button>
          {onClose !== undefined && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                onClose();
                this.setState({ failed: false });
              }}
            >
              Close
            </Button>
          )}
        </div>
      </div>
    );
    if (onClose === undefined) return <div className="grid h-full place-items-center">{words}</div>;
    return (
      <div className="fixed inset-x-4 top-1/3 z-50 mx-auto max-w-sm rounded-lg border border-l2 bg-panel shadow-lg">
        {words}
      </div>
    );
  }
}

/** A part drawn within a boundary of its own. */
export function bounded<P extends object>(Part: ComponentType<P>): (props: P) => ReactNode {
  return (props) => (
    <Boundary>
      <Part {...props} />
    </Boundary>
  );
}
