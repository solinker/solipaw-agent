/** A passage in both supported languages; the English text must not contain Chinese characters. */
export interface LegalText {
  zh: string
  en: string
}

export interface LegalSection {
  id: string
  title: LegalText
  paragraphs: LegalText[]
  /** A bulleted list shown after the paragraphs. */
  items?: LegalText[]
  /** Paragraphs shown after the list. */
  after?: LegalText[]
  links?: { label: LegalText; href: string }[]
}

export interface LegalSource {
  title: LegalText
  description: LegalText
  sections: LegalSection[]
}

export const text = (zh: string, en: string): LegalText => ({ zh, en })
