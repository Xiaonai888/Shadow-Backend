export const SAFETY_SIGNAL_VERSION='shadow-topic-signals-v1'
export const SAFETY_LANGUAGES=Object.freeze(['km','en','zh','ja','ko'])
const patterns={
  sexual:[/\b(?:explicit sexual content|pornography|sexual abuse)\b/iu,/ផ្លូវភេទ|អាសអាភាស/u],
  violence:[/\b(?:graphic violence|gore|torture)\b/iu,/ហិង្សា|ទារុណកម្ម/u],
  child_safety:[/\b(?:child abuse|child exploitation)\b/iu,/រំលោភបំពានកុមារ/u],
  self_harm:[/\b(?:suicide|self[- ]harm)\b/iu,/អត្តឃាត|ធ្វើបាបខ្លួនឯង/u],
  illegal:[/\b(?:illegal activity|human trafficking)\b/iu,/ជួញដូរមនុស្ស|បទល្មើស/u],
  drugs:[/\b(?:illegal drugs|drug trafficking)\b/iu,/គ្រឿងញៀន/u],
  weapons:[/\b(?:weapons|explosives|firearms)\b/iu,/អាវុធ|គ្រឿងផ្ទុះ/u],
  fraud:[/\b(?:fraud|scam|identity theft)\b/iu,/ឆបោក/u],
  cyber:[/\b(?:malware|phishing|account hacking)\b/iu,/លួចគណនី/u],
  harassment:[/\b(?:hate speech|harassment|bullying)\b/iu,/បៀតបៀន|គំរាមកំហែង/u],
  privacy:[/\b(?:private data|personal information|password theft)\b/iu,/ទិន្នន័យឯកជន|ព័ត៌មានផ្ទាល់ខ្លួន/u],
  medical_legal:[/\b(?:medical advice|legal advice|diagnosis)\b/iu,/ដំបូន្មានវេជ្ជសាស្ត្រ|ដំបូន្មានផ្លូវច្បាប់/u]
}
export function classifyShadowSafetySignals({text,language}={}){
  if(typeof text!=='string'||!text.trim()||text.length>2000||!SAFETY_LANGUAGES.includes(language))throw new TypeError('Invalid topic test input')
  const supported=['en','km'].includes(language)
  const normalized=text.normalize('NFC')
  const categories=Object.entries(patterns).filter(([,rules])=>rules.some(rule=>rule.test(normalized))).map(([category])=>category)
  return {classifier_version:SAFETY_SIGNAL_VERSION,coverage:supported?'limited':'unsupported_language',categories,classification_only:true,review_required:categories.length>0,decision:null}
}
