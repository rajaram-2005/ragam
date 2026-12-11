// Independently decode native Klyvaron HSG output with FFmpeg/FFprobe.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ImageStudio } from '../src/klyvaron/hsg/image-studio.mjs'
import { VideoStudio } from '../src/klyvaron/hsg/video-studio.mjs'
const directory = mkdtempSync(join(tmpdir(), 'ragam-hsg-independent-decode-'))
const run = (command, args) => { const result = spawnSync(command, args, { encoding: 'utf8', timeout: 180_000, maxBuffer: 16 * 1024 * 1024 }); if (result.error) throw result.error; assert.equal(result.status, 0, `${command} ${args.join(' ')} failed:\n${result.stderr}`); return result.stdout }
const probe = (path) => JSON.parse(run('ffprobe', ['-v','error','-show_entries','stream=codec_name,codec_type,width,height,nb_frames','-of','json',path]))
try {
 const imageStudio=new ImageStudio(), videoStudio=new VideoStudio(), prompt='a house on a coast, wide shot', results=[]
 for (const tier of ['lite','pro','max']) {
  const image=imageStudio.execute({prompt,tier,seed:20261206}); assert.ok(Buffer.isBuffer(image.png)&&image.png.length>128)
  const imagePath=join(directory,`${tier}.png`); writeFileSync(imagePath,image.png,{flag:'wx'})
  const imageStream=probe(imagePath).streams?.find(stream=>stream.codec_type==='video'); assert.ok(imageStream); assert.equal(imageStream.codec_name,'png'); assert.equal(imageStream.width,image.width); assert.equal(imageStream.height,image.height)
  run('ffmpeg',['-nostdin','-v','error','-i',imagePath,'-frames:v','1','-f','null','-'])
  results.push({modality:'image',tier,modelId:image.modelId,width:image.width,height:image.height,bytes:image.png.length,decoded:true})
  const video=videoStudio.execute({prompt,tier,seed:20261206}); assert.ok(Buffer.isBuffer(video.mp4)&&video.mp4.length>512)
  const videoPath=join(directory,`${tier}.mp4`); writeFileSync(videoPath,video.mp4,{flag:'wx'})
  const stream=probe(videoPath).streams?.find(item=>item.codec_type==='video'); assert.ok(stream); assert.equal(stream.codec_name,'mjpeg'); assert.equal(stream.width,video.width); assert.equal(stream.height,video.height)
  const md5=run('ffmpeg',['-nostdin','-v','error','-i',videoPath,'-map','0:v:0','-f','framemd5','-'])
  const frames=md5.split(/\r?\n/).filter(line=>line&&!line.startsWith('#')); assert.equal(frames.length,video.frameCount)
  const distinct=new Set(frames.map(line=>line.split(',').at(-1).trim())); assert.ok(distinct.size>1)
  results.push({modality:'video',tier,modelId:video.modelId,width:video.width,height:video.height,frames:frames.length,distinctFrames:distinct.size,bytes:video.mp4.length,decoded:true})
 }
 console.log(JSON.stringify({status:'PASS',decoder:'FFmpeg/FFprobe',independentDecode:true,results},null,2))
} finally { rmSync(directory,{recursive:true,force:true}) }
