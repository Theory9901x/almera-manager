import puppeteer from 'puppeteer'

let browserPromise = null

// El Chromium se reutiliza entre informes, pero puede morir por su cuenta (falta de memoria en el
// VPS, un crash). Antes la promesa cacheada seguia apuntando al navegador muerto y TODOS los PDF
// del sistema fallaban con ConnectionClosedError hasta reiniciar el proceso a mano. Ahora el
// evento 'disconnected' descarta el cache y la siguiente peticion lanza uno nuevo.
function getBrowser() {
  if (!browserPromise) {
    const launching = puppeteer.launch({ headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'] })
    browserPromise = launching
    launching.then(
      browser => browser.once('disconnected', () => { if (browserPromise === launching) browserPromise = null }),
      () => { if (browserPromise === launching) browserPromise = null },
    )
  }
  return browserPromise
}

async function openPage() {
  const browser = await getBrowser()
  if (browser.connected === false) {
    browserPromise = null
    return (await getBrowser()).newPage()
  }
  try {
    return await browser.newPage()
  } catch {
    // Murio entre la comprobacion y el uso: un reintento con un navegador nuevo, no mas.
    browserPromise = null
    browser.close().catch(() => undefined)
    return (await getBrowser()).newPage()
  }
}

/**
 * @param {string} html
 * @param {{ landscape?: boolean, footerLabel?: string }} [options] Apaisado para los formatos con
 *   muchas columnas de evaluado: en vertical, el texto del criterio se estruja hasta ser ilegible.
 *   footerLabel activa numeracion de pagina "N de M" via el pie propio de Puppeteer — opt-in, para
 *   no cambiar el margen/comportamiento de los informes que ya no la llevan.
 */
export async function renderPdf(html, options = {}) {
  const page = await openPage()
  try {
    await page.setContent(html, { waitUntil: 'networkidle0' })
    const hasFooter = Boolean(options.footerLabel)
    return await page.pdf({
      format: 'A4',
      printBackground: true,
      landscape: Boolean(options.landscape),
      margin: { top: '16mm', bottom: hasFooter ? '20mm' : '16mm', left: '14mm', right: '14mm' },
      displayHeaderFooter: hasFooter,
      headerTemplate: '<span></span>',
      footerTemplate: hasFooter
        ? `<div style="width:100%;font-size:8px;color:#94a3b8;text-align:center;font-family:Arial,Helvetica,sans-serif;">${options.footerLabel} — página <span class="pageNumber"></span> de <span class="totalPages"></span></div>`
        : '<span></span>',
    })
  } finally {
    await page.close().catch(() => undefined)
  }
}

export async function closePdfBrowser() {
  if (!browserPromise) return
  const browser = await browserPromise
  await browser.close()
  browserPromise = null
}
