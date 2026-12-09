const path = require('path')
const express = require('express')

module.exports = function createAcceptableUsePolicyRouter({
  authorize,
  aupFile,
}) {
  const router = express.Router()
  const absoluteFile =
    typeof aupFile === 'string' ? path.resolve(aupFile) : null

  router.get('/acceptable-use-policy', authorize, (req, res) => {
    if (!absoluteFile)
      return res.status(503).json({ message: 'serviceUnavailable' })
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': 'inline; filename="acceptable-use-policy.pdf"',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    })
    return res.sendFile(
      absoluteFile,
      { dotfiles: 'allow', cacheControl: false, lastModified: false },
      (error) => {
        if (!error) return
        if (res.headersSent) return res.destroy()
        const missing =
          error.code === 'ENOENT' ||
          error.status === 404 ||
          error.statusCode === 404
        res.removeHeader('Content-Disposition')
        res.removeHeader('Content-Type')
        return res.status(missing ? 404 : 503).json({
          message: missing ? 'documentNotFound' : 'serviceUnavailable',
        })
      }
    )
  })

  return router
}
