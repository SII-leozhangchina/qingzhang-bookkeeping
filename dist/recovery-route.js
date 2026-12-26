(function(){
  'use strict';
  const params=new URLSearchParams(location.hash.slice(1));
  if(params.get('type')==='recovery'||params.has('error')||params.has('error_code')){
    // Replace the callback entry so Back does not leave tokens in history.
    location.replace('/reset-password.html'+location.hash);
  }else{
    location.replace('/app.html'+location.search+location.hash);
  }
})();
