// The shared src/ parsers name one DOM type that Node also implements. Keep the worker's libs DOM-free.
type BlobPart = import("node:buffer").BlobPart;
