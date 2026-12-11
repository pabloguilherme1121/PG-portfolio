const fs=require('node:fs'),path=require('node:path')
const types={'.png':'image','.jpg':'image','.jpeg':'image','.webp':'image','.gif':'image','.mp4':'video','.webm':'video','.mp3':'audio','.wav':'audio','.pdf':'pdf'}
const extra=[]
for(const entry of fs.readdirSync('public/galeria',{withFileTypes:true})){
 const name=entry.name,type=types[path.extname(name).toLowerCase()]
 if(entry.isFile()&&type)extra.push({url:'galeria/'+encodeURIComponent(name),name,type})
}
fs.writeFileSync('public/extras.js','window.extras='+JSON.stringify(extra)+'\n')
