declare module "*.html?raw" {const content:string;export default content;}
/** A stylesheet as a string, with its @imports resolved (the worker inlines the Studio frame styles). */
declare module "*.css?inline" {const content:string;export default content;}
