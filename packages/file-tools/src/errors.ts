export type FileImportCode = 'invalid' | 'limit' | 'empty' | 'encoding' | 'unsupported' | 'sheet' | 'formula'
export class FileImportError extends Error {
  constructor(readonly code: FileImportCode) { super(code) }
}
