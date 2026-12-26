// Entry CSS is bundled as text by the vendor builder.
declare module "*.css" {
  const text: string;
  export default text;
}
