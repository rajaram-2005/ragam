// RAGAM scene workspace → versioned HSG scene schema.
// The current scene editor produces unit-box primitives; unsupported geometry is rejected.
const UNIT_BOX = [
 -1,-1,1,1,-1,1,1,1,1,-1,-1,1,1,1,1,-1,1,1,
 -1,-1,-1,-1,1,-1,1,1,-1,-1,-1,-1,1,1,-1,1,-1,-1,
 -1,-1,-1,-1,-1,1,-1,1,1,-1,-1,-1,-1,1,1,-1,1,-1,
 1,-1,-1,1,1,-1,1,1,1,1,-1,-1,1,1,1,1,-1,1,
 -1,1,-1,-1,1,1,1,1,1,-1,1,-1,1,1,1,1,1,-1,
 -1,-1,-1,1,-1,-1,1,-1,1,-1,-1,-1,1,-1,1,-1,-1,1,
]
export function sceneToHsgScene(objects, { width = 512, height = 512, seed = 0 } = {}) {
 if (!Array.isArray(objects) || objects.length < 1 || objects.length > 48) throw new Error('The HSG scene needs 1–48 objects.')
 const sceneObjects = objects.filter((object) => object.visible !== false).map((object) => {
  const vertices = object.geometry?.vertices
  if (!Array.isArray(vertices) || vertices.length !== UNIT_BOX.length || vertices.some((v, i) => Math.abs(v - UNIT_BOX[i]) > 1e-6)) throw new Error(`Geometry for "${object.name || object.id}" is unsupported by native HSG. The scene was not simplified.`)
  return { id: String(object.id), kind: 'primitive', name: String(object.name ?? 'Box').slice(0,200), geometry: { type:'box', params:{ width:2,height:2,depth:2 } }, material:{ color:[0.35,0.55,0.82],roughness:0.65,metalness:0.05 }, transform: object.transform ?? {}, visible:true }
 })
 if (!sceneObjects.length) throw new Error('The HSG scene needs at least one visible object.')
 return { version:1, world:{name:'RAGAM Image Workspace',seed}, objects:sceneObjects, camera:{transform:{position:[0,3.5,8],rotation:[0,0,0],scale:[1,1,1]}}, render:{width,height} }
}
