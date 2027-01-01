// Two fictional pages for the README walkthrough. Only serve these records on loopback.
import { createServer } from 'node:http'

const products = [
  ['001', 'Notebook'],
  ['002', 'Pen'],
  ['003', 'Folder'],
  ['004', 'Ruler'],
]

const server = createServer((request, response) => {
  const first = request.url === '/catalog/1'
  if (!first && request.url !== '/catalog/2') return response.writeHead(404).end()
  const items = first ? products.slice(0, 2) : products.slice(2)
  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
  response.end(`<!doctype html>
    <html lang="en"><title>Stationery catalog</title>
    <style>
      body { max-width: 36rem; margin: 10vh auto; padding: 1rem; font: 18px system-ui; color: #20342e }
      table { width: 100%; border-collapse: collapse; margin-bottom: 1rem }
      th, td { text-align: left; padding: .75rem; border-bottom: 1px solid #d7e4de }
      th { background: #ecf6f0 }
    </style>
    <h1>Stationery catalog</h1>
    <table>
      <thead><tr><th>Code</th><th>Item</th></tr></thead>
      <tbody>${items.map(([code, item]) => `<tr><td>${code}</td><td>${item}</td></tr>`).join('')}</tbody>
    </table>
    ${first ? '<a href="/catalog/2">Next</a>' : '<a href="/catalog/1">Previous</a>'}
    </html>`)
})

server.listen(0, '127.0.0.1', () => {
  console.log(`http://127.0.0.1:${server.address().port}/catalog/1`)
})
