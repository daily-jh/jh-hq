/* Exact message readback, no authority to execute or resend. */
(function(root,factory){
  var api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.HQMessageReadback=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  function id(v){
    if(typeof v==='number')return Number.isSafeInteger(v)&&v>0?v:null;
    if(typeof v!=='string'||!/^[1-9][0-9]*$/.test(v))return null;
    var n=Number(v);return Number.isSafeInteger(n)&&String(n)===v?n:null;
  }
  function targets(v){
    if(!Array.isArray(v)||v.length>20||v.some(function(x){return typeof x!=='string'||!/^[a-z][a-z0-9_-]{0,49}$/.test(x);})||new Set(v).size!==v.length)return null;
    return v.slice().sort();
  }
  function match(expected,row,mid){
    var a=targets(expected&&expected.mentions),b=targets(row&&row.mentions);
    return !!(expected&&row&&mid!==null&&id(row.id)===mid&&row.sender===expected.sender&&
      row.room===expected.room&&row.text===expected.text&&a&&b&&a.length===b.length&&
      a.every(function(x,i){return x===b[i];}));
  }
  function verify(expected,receipt,read){
    var mid=id(receipt&&receipt.id);
    if(!match(expected,receipt,mid))return Promise.reject(Error('메시지 전송 결과 미확인 · 재전송하지 말고 대화 기록을 확인하세요.'));
    return Promise.resolve().then(function(){return read(mid);}).then(function(data){
      var rows=Array.isArray(data)?data:data&&data.messages;
      var found=Array.isArray(rows)?rows.filter(function(r){return r&&id(r.id)===mid;}):[];
      if(found.length!==1||!match(expected,found[0],mid))throw Error('readback mismatch');
      return found[0];
    }).catch(function(){throw Error('메시지 #'+mid+' 수신자 저장 미확인 · 재전송하지 말고 대화 기록을 확인하세요.');});
  }
  return {verify:verify};
});
