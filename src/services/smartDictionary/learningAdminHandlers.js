import {LearningAdminError,learningAdminActor,learningListQuery,learningResolution} from './learningAdminPolicy.js';
export function createLearningAdminHandlers({repository}={}){
  if(!['overview','queue','runs','resolve'].every(k=>typeof repository?.[k]==='function'))throw Error('Learning repository required');
  function wrap(fn){return async(req,res)=>{res.set('Cache-Control','private, no-store');res.set('Vary','Authorization');try{const actor=learningAdminActor(req);return res.json({ok:true,data:await fn(req,actor)});}catch(e){const known=e instanceof LearningAdminError;return res.status(known?e.status:503).json({ok:false,code:known?e.code:'DICTIONARY_LEARNING_UNAVAILABLE',message:known?e.message:'Learning management unavailable.'});}};}
  return Object.freeze({
    learningOverview:wrap(req=>{if(Object.keys(req.query??{}).length)throw new LearningAdminError('Invalid learning request.');return repository.overview();}),
    learningQueue:wrap(req=>repository.queue(learningListQuery(req.query??{},'queue'))),
    learningRuns:wrap(req=>repository.runs(learningListQuery(req.query??{},'runs'))),
    learningResolve:wrap((req,actor)=>repository.resolve(actor,learningResolution(req.body)))
  });
}
