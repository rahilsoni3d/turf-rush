// Builds preview.html: a single-file, single-player version (you vs. bots) that runs fully in the browser.
const fs = require('fs');
const game = fs.readFileSync(__dirname + '/game.js', 'utf8');
const html = fs.readFileSync(__dirname + '/public/index.html', 'utf8');
const inject = '<script>window.__LOCAL__=true;</script>\n<script>\n' + game + '\n</script>';
fs.writeFileSync(__dirname + '/preview.html', html.replace('<!--LOCAL_INJECT-->', () => inject));
console.log('preview.html written');
