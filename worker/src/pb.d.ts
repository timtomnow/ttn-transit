// .pb files are bundled as binary data (wrangler.toml [[rules]] type = "Data").
declare module '*.pb' {
  const data: ArrayBuffer;
  export default data;
}
