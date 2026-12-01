"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {isMissingShortOptionTable}=require("../lib/missing-short-option-schema");
test("recognizes PostgREST missing short order table only for that exact table",()=>{
 assert.equal(isMissingShortOptionTable({code:"PGRST205",message:"Could not find the table 'public.paper_short_option_orders' in the schema cache"},"paper_short_option_orders"),true);
 assert.equal(isMissingShortOptionTable({code:"PGRST205",message:"Could not find the table 'public.paper_short_option_orders' in the schema cache"},"paper_short_option_positions"),false);
});
test("recognizes PostgreSQL missing short position relation",()=>{
 assert.equal(isMissingShortOptionTable({code:"42P01",message:"relation public.paper_short_option_positions does not exist"},"paper_short_option_positions"),true);
});
test("does not mask unrelated database errors or missing columns",()=>{
 assert.equal(isMissingShortOptionTable({code:"42501",message:"permission denied for table paper_short_option_positions"},"paper_short_option_positions"),false);
 assert.equal(isMissingShortOptionTable({code:"PGRST204",message:"Could not find column product"},"paper_short_option_positions"),false);
 assert.equal(isMissingShortOptionTable({code:"PGRST205",message:"Could not find table paper_derivative_positions"},"paper_short_option_positions"),false);
});
