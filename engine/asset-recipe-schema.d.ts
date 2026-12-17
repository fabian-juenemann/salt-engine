/** Draft 2020-12 JSON Schema for an AssetRecipe. No runtime or Three dependency. */
export const assetRecipeSchema: Readonly<{
  $schema:'https://json-schema.org/draft/2020-12/schema';
  $id:'urn:saltkit:asset-recipe:1';
  title:string;
  description:string;
  type:'object';
  properties:Readonly<Record<string,unknown>>;
  required:readonly ['parts'];
  additionalProperties:false;
  $defs:Readonly<Record<string,unknown>>;
}>;
