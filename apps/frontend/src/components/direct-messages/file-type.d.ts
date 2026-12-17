// The legacy TypeScript resolver cannot follow file-type's exports map.
declare module 'file-type' {
  export { fileTypeFromBuffer } from 'file-type/source/index';
}
