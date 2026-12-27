/** What the app uses of libheif-js, whose own types are of the file without the program in it. */
declare module "libheif-js/libheif-wasm/libheif-bundle.mjs" {
  interface HeifPicture {
    get_width(): number;
    get_height(): number;
    /** Writes its pixels into `into`; `done` gets that back, or null when they cannot be read. */
    display(into: ImageData, done: (read: ImageData | null) => void): void;
  }
  export default function libheif(): {
    readonly HeifDecoder: new () => { decode(file: Uint8Array): readonly HeifPicture[] };
  };
}
