/** Where checked values are kept past a reload or a launch. */
export interface LastSeenStorage {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
}
/**
 * Keeps values in `place` from now on, for an app without a browser's storage; those of the place before are let go. With
 * null such an app keeps none past this launch: it is with no server.
 */
export declare function keepLastSeenIn(place: LastSeenStorage | null): void;
/** Lets go of everything kept so far. */
export declare function forgetLastSeen(): void;
export interface LastSeen<T> {
    readonly get: () => T | undefined;
    readonly set: (value: T) => void;
}
export declare function lastSeen<T>(key: string, check?: (stored: unknown) => T | undefined): LastSeen<T>;
/** Tells which version of the app this is: something that is another for each build of it. */
export declare function lastSeenVersion(id: string): void;
/** A value that only this version of the app reads back: its types are then the ones it was written with. */
export declare function ownLastSeen<T>(key: string): LastSeen<T>;
/** How many of the values kept by folder a device keeps, those of the folders shown last. */
export declare const FOLDERS_KEPT = 20;
/**
 * One value for each of many (every chat's, every folder's): the device keeps those of the `most` shown last, so that
 * they do not fill its storage.
 */
export declare const lastSeenOf: <T>(family: string, most: number, check: (stored: unknown) => T | undefined) => ((id: string) => LastSeen<T>);
/** The same for values that only this version of the app reads back. */
export declare const ownLastSeenOf: <T>(family: string, most: number) => ((id: string) => LastSeen<T>);
/**
 * Writes what a page cannot do without into `place`: when that is full, the copies kept here go, one after another,
 * until it fits, those shown longest ago first: the server has them all.
 */
export declare function writeOverCopies(place: Storage, key: string, value: string): void;
/** A value of the contracts' `schema`, as `lastSeen`'s check. */
export declare function checkedBy<T>(schema: {
    safeParse(value: unknown): {
        success: true;
        data: T;
    } | {
        success: false;
    };
}): (stored: unknown) => T | undefined;
/** A view's value that starts as this device saw it last (null: never) and keeps each new one it shows. */
export declare function useLastSeen<T>(kept: LastSeen<T>): readonly [T | null, (value: T) => void];
