import { readFileSync } from 'fs'
import { join } from 'path'
import { write } from './output.js'

const site = join(import.meta.dir, '../src/host/web/site')

// The downloadable file needs no neighbours. Only the installed site links
// to the manifest, touch icon and preview for messaging apps.
export function webPages(html, output, assets) {
  const app = JSON.parse(readFileSync(join(site, 'manifest.webmanifest'), 'utf8'))
  const icon = app.icons[0].src
  const mark = readFileSync(join(site, 'icon.svg')).toString('base64')
  const title = Bun.escapeHTML(app.name)
  const description = Bun.escapeHTML(app.description)
  const base = process.env.KNF_SITE_URL
  const url = base ? `\n    <meta property="og:url" content="${Bun.escapeHTML(base)}" />` : ''
  const preview = base ? new URL('preview.png', base).href : 'preview.png'
  const tags = `
    <meta name="description" content="${description}" />
    <meta name="theme-color" content="${app.theme_color}" />
    <meta name="apple-mobile-web-app-title" content="${title}" />
    <meta name="apple-mobile-web-app-status-bar-style" content="default" />
    <meta name="mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-capable" content="yes" />`
  const links = `
    <link rel="manifest" href="manifest.webmanifest" />
    <link rel="apple-touch-icon" href="${icon}" />
    <meta property="og:type" content="website" />${url}
    <meta property="og:title" content="${title}" />
    <meta property="og:description" content="${description}" />
    <meta property="og:image" content="${Bun.escapeHTML(preview)}" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta property="og:image:alt" content="KNF Voice playing the three parts of Parallax with the Rack and Motion panels open" />
    <meta name="twitter:card" content="summary_large_image" />`
  const favicon = `
    <link rel="icon" type="image/svg+xml" href="data:image/svg+xml;base64,${mark}" />`
  const head = (extra) => html.replace('</title>', () => '</title>' + tags + extra + favicon)
  write(output, head(''))
  write(join(assets, 'index.html'), head(links))
}
