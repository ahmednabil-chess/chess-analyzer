import re
h=open('/downloads/repo/index.html',encoding='utf-8').read()
app=open('/downloads/repo/_app_current.js',encoding='utf-8').read()
marker='window.Chess=module.exports.Chess;})();'
i=h.index(marker)+len(marker)
j=h.index('</script>',i)
h=h[:i]+'\n'+app+'\n'+h[j:]
open('/downloads/repo/index.html','w',encoding='utf-8').write(h)
print('rebuilt', len(h), 'bytes')
