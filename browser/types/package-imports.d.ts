/* What a package may import that has no types Leaf can find, which is then `any`: a file by
   its URL, and a module by the address the page serves it at, where the package's own
   libraries and other packages' widgets stand. Only an address that `paths` in
   `tsconfig.package.json` leaves open comes here, so Leaf's public modules keep their
   types, and a wrong name under `/runtime/` is still an error. */
declare module "https://*";
declare module "http://*";
declare module "data:*";
// @ts-ignore TypeScript reads a leading `/` as a file's path and refuses the declaration,
// but matches imports with it all the same.
declare module "/vendor/*";
// @ts-ignore
declare module "/widgets/*";
