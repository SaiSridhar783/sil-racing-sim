declare module "*.wasm" {
  const url: string;
  export default url;
}

declare module "*-worker.js" {
  const source: string;
  export default source;
}
