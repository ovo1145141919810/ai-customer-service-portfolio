import {it,expect} from 'vitest';
import * as dialogue from '../packages/inventory-agent/src/source-owned-business-dialogue.js';
import type {CatalogueDocument} from '../packages/product-knowledge/src/workbook-catalogue-contracts.js';
const document=(row:number):CatalogueDocument=>({row,publicName:'Synthetic cream '+row,specification:'50ml',facts:{benefits:'A moisturiser.'},cells:{benefits:'产品参考!F'+row},references:['S1']});
it('selects an actual catalogue identity without confusing row numbers and candidate positions',()=>{
 const wire=dialogue.makeCatalogueSelectionWire([document(191),document(103)]);
 expect(wire.parse({candidateId:'catalogue_191'})?.row).toBe(191);
 expect(wire.parse({candidateId:'catalogue_103'})?.row).toBe(103);
 expect(wire.parse({candidateId:null})).toBeUndefined();
 expect(()=>wire.parse({candidateId:'catalogue_999'})).toThrow();
 expect(()=>wire.parse({candidate:191})).toThrow();
});
it('maps a field-scoped source reference to exact original bytes while retaining freely written customer text',()=>{
 const wire=dialogue.makeBusinessCompositionWire([{id:'p1',question:'What ingredients?',field:'ingredients',fieldText:'Watermelon Extract（西瓜提取物）',fullInci:false}]);
 const parsed=wire.parse({text:'资料列出西瓜提取物。',detailSupport:[{id:'p1',sourceQuoteId:'p1_source_0'}]});
 expect(parsed).toEqual({text:'资料列出西瓜提取物。',detailSupport:[{id:'p1',quote:'Watermelon Extract（西瓜提取物）'}]});
});
it('refuses another question field, copied or invented source prose, and incomplete slot coverage',()=>{
 const wire=dialogue.makeBusinessCompositionWire([
  {id:'p1',question:'What ingredients?',field:'ingredients',fieldText:'Watermelon Extract.',fullInci:false},
  {id:'p2',question:'How much?',field:'usage',fieldText:'Apply after cleansing.',fullInci:false}]);
 expect(()=>wire.parse({text:'Synthetic',detailSupport:[{id:'p1',sourceQuoteId:'p2_source_0'},{id:'p2',sourceQuoteId:null}]})).toThrow();
 expect(()=>wire.parse({text:'Synthetic',detailSupport:[{id:'p1',quote:'西瓜提取物'},{id:'p2',sourceQuoteId:null}]})).toThrow();
 expect(()=>wire.parse({text:'Synthetic',detailSupport:[{id:'p1',sourceQuoteId:null}]})).toThrow();
});
it('does not let a highlighted ingredients source establish a complete INCI list',()=>{
 const wire=dialogue.makeBusinessCompositionWire([{id:'p1',question:'Full INCI?',field:'ingredients',fieldText:'Watermelon Extract.',fullInci:true}]);
 expect(wire.parse({text:'Our team will verify the full list.',detailSupport:[{id:'p1',sourceQuoteId:null}]}).detailSupport).toEqual([{id:'p1',quote:null}]);
 expect(()=>wire.parse({text:'The complete list is Watermelon Extract.',detailSupport:[{id:'p1',sourceQuoteId:'p1_source_0'}]})).toThrow();
});
