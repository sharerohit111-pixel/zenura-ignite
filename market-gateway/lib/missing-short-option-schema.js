"use strict";
function isMissingShortOptionTable(error,tableName){
 if(!["42P01","PGRST205"].includes(String(error?.code||"")))return false;
 const message=String(error?.message||"").toLowerCase();
 return message.includes(String(tableName||"").toLowerCase())
  &&/(does not exist|could not find|schema cache|not found)/.test(message);
}
module.exports={isMissingShortOptionTable};
