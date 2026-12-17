export const navBlocks: Record<string, any>;
export const navThree: Record<string, any>;
export const mathcat: Record<string, any>;
export const YUKA: Record<string, any>;
export function createNavMesh(): any;
export function findPath(navMesh: any, start: number[], end: number[], halfExtents: number[], filter?: any): any;
export function findSmoothPath(navMesh: any, start: number[], end: number[], halfExtents: number[], filter?: any): any;
export function findNearestPoly(result: any, navMesh: any, center: number[], halfExtents: number[], filter?: any): any;
