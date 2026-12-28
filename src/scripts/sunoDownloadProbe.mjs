// Manual Render Shell probe. Does not require tokens or write files.
// Usage: node src/scripts/sunoDownloadProbe.mjs 'https://suno.com/song/<uuid>'
import {inspectSunoSongPage} from '../services/sunoDownloadDiagnostics.js'
const link=process.argv[2]
if(!link) {
  console.error('Usage: node src/scripts/sunoDownloadProbe.mjs https://suno.com/song/<song-id>')
  process.exitCode=2
} else {
  try {
    const result=await inspectSunoSongPage(link)
    console.log(JSON.stringify(result,null,2))
    if(!result.ok)process.exitCode=1
  } catch {
    console.error(JSON.stringify({ok:false,code:'SUNO_PROBE_UNEXPECTED_ERROR'}))
    process.exitCode=1
  }
}
