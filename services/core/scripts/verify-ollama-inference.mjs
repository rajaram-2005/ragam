// Live verification of an already-downloaded Ollama model. No pull, weight upload or cloud fallback.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { OnlineApp } from '../src/online/app.mjs'
const baseUrl=process.env.OLLAMA_BASE_URL?.trim().replace(/\/$/,'')
const model=process.env.OLLAMA_MODEL?.trim()
if(!baseUrl||!model){console.error('Set OLLAMA_BASE_URL (OpenAI-compatible /v1 base) and OLLAMA_MODEL (exact installed model ID).');process.exit(2)}
const parsed=new URL(baseUrl); assert.ok(['http:','https:'].includes(parsed.protocol))
const dataDir=mkdtempSync(join(tmpdir(),'ragam-ollama-live-verify-'))
const app=new OnlineApp({dataDir,localSingleUser:true,trustedOrigins:[parsed.origin],timeoutMs:180_000})
try{
 app.store.saveConnection('ollama',{baseUrl})
 const discovery=await app.refreshModels('ollama'); assert.ok(discovery.models.includes(model),`Ollama did not list exact model ID ${model}`)
 const verified=await app.verifyProviderInference('ollama',{model,authorizeBillableRequest:true,providerRevision:app.store.revision},{session:{accountId:app.localAccountId}})
 const record=app.store.connections.find(connection=>connection.id==='ollama')
 assert.equal(record.connectionCheck.inference,'verified'); assert.ok(record.verified?.[model])
 console.log(JSON.stringify({status:'PASS',runtime:'Ollama',location:'local Core-host runtime',model,discovered:true,inference:record.connectionCheck.inference,evidence:verified.connectionCheck?.state??record.connectionCheck.state,cloudFallback:false,weightsUploaded:false},null,2))
}finally{app.close();rmSync(dataDir,{recursive:true,force:true})}
