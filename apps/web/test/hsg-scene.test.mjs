import test from 'node:test'
import assert from 'node:assert/strict'
import { sceneToHsgScene } from '../src/hsg-scene.js'
import { boxGeometry } from '../src/geometry.js'

test('scene serializer preserves supported box geometry and transforms', () => {
  const scene = sceneToHsgScene([{
    id:'box-a', name:'Edited cube', geometry:boxGeometry(1),
    transform:{position:[2,3,4],rotation:[10,20,30],scale:[1,2,1]}, visible:true,
  }], {width:512,height:512,seed:9})
  assert.equal(scene.version,1)
  assert.equal(scene.world.seed,9)
  assert.equal(scene.objects[0].id,'box-a')
  assert.deepEqual(scene.objects[0].transform.position,[2,3,4])
  assert.deepEqual(scene.objects[0].transform.rotation,[10,20,30])
  assert.deepEqual(scene.objects[0].transform.scale,[1,2,1])
  assert.equal(scene.render.width,512)
})

test('scene serializer omits hidden objects and rejects unsupported geometry', () => {
  const scene = sceneToHsgScene([
    {id:'shown',geometry:boxGeometry(1),transform:{},visible:true},
    {id:'hidden',geometry:boxGeometry(1),transform:{},visible:false},
  ])
  assert.deepEqual(scene.objects.map((object)=>object.id),['shown'])
  assert.throws(()=>sceneToHsgScene([{id:'other',geometry:{vertices:[0,0,0]},transform:{},visible:true}]),/unsupported by native HSG/)
})

test('scene serializer refuses an empty visible scene and enforces the HSG object cap', () => {
  assert.throws(()=>sceneToHsgScene([{id:'hidden',geometry:boxGeometry(1),visible:false}]),/at least one visible/)
  assert.throws(()=>sceneToHsgScene(Array.from({length:49},(_,i)=>({id:String(i),geometry:boxGeometry(1),transform:{},visible:true}))),/1–48/)
})
