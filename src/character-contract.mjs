export function validateCharacter(c,{requireProductionApproval=false}={}){
 if(!c||typeof c.id!=='string'||!c.id.startsWith('character:'))throw Error('missing ID');
 if(!c.rig||!Array.isArray(c.rig.minimumClips)||c.rig.minimumClips.length<8)throw Error('motion spec incomplete');
 if(!Array.isArray(c.sockets)||!c.sockets.includes('hand.R.grip'))throw Error('grip socket missing');
 if(requireProductionApproval&&(!c.referenceHash||c.approval!=='approved'))throw Error('reference approval missing');
 return true;
}
export function socketTransformFromRig(character,boneMatrices,socket){
 validateCharacter(character);
 if(!character.sockets.includes(socket))throw Error('undeclared socket '+socket);
 if(!boneMatrices||!boneMatrices[socket])throw Error('live transform missing');
 return boneMatrices[socket];
}
