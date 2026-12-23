import {it,expect} from 'vitest';
import {parseBusinessRequestFrame,businessRequestFrameJsonSchema} from '../packages/inventory-agent/src/business-request-frame.js';

const quote=(text:string,utteranceId='current')=>({utteranceId,text});
const hello=()=>({schemaVersion:1,locale:'en',questions:[{id:'p1',kind:'conversation',request:quote('Hello!')}]});
const customers=[{id:'current',text:'Hello!'}];

it('provides a machine-readable strict response schema for the same frame parser',()=>{
 expect(businessRequestFrameJsonSchema).toMatchObject({type:'object',additionalProperties:false,
  properties:{questions:{type:'array',items:{type:'object',additionalProperties:false,properties:{request:{type:'object'},product:expect.any(Object)}}},requirements:{type:'array'}}});
});

it('keeps an ordinary greeting free of product, data-source and task requirements',()=>{
 expect(parseBusinessRequestFrame(hello(),customers)).toEqual({...hello(),requirements:[]});
});

it('retains ingredients, amount, frequency and another product stock as four semantic requests',()=>{
 const customer='For Fictional Cream 90ml, what are the ingredients, amount and frequency? Is Fictional Shield 30ml in stock?';
 const product={kind:'named',quote:quote('Fictional Cream 90ml')};
 const frame={schemaVersion:1,locale:'en',questions:[
  {id:'p1',kind:'ingredients',request:quote('ingredients'),product,ingredientsScope:'public_info'},
  {id:'p2',kind:'application_amount',request:quote('amount'),product},
  {id:'p3',kind:'application_frequency',request:quote('frequency'),product},
  {id:'p4',kind:'inventory',request:quote('in stock'),product:{kind:'named',quote:quote('Fictional Shield 30ml')}}]};
 expect(parseBusinessRequestFrame(frame,[{id:'current',text:customer}]).questions).toEqual(frame.questions);
});

it('retains both commercial requests even when the product identity is not supplied',()=>{
 const frame={schemaVersion:1,locale:'ms',questions:[
  {id:'p1',kind:'quotation',request:quote('harga')},{id:'p2',kind:'lead_time',request:quote('tarikh penghantaran')}]};
 expect(parseBusinessRequestFrame(frame,[{id:'current',text:'Boleh sahkan harga dan tarikh penghantaran toner khas saya?'}]).questions).toHaveLength(2);
});

it('accepts a need-based recommendation query without inventing a selected SKU',()=>{
 const frame={schemaVersion:1,locale:'zh',questions:[{id:'p1',kind:'recommendation',request:quote('脸很干'),search:{query:'facial moisturiser for dry skin',productType:'moisturiser'}}]};
 expect(parseBusinessRequestFrame(frame,[{id:'current',text:'我最近脸很干，有什么产品推荐？'}]).questions[0]).not.toHaveProperty('product');
});

it.each([
 ['missing customer',()=>({...hello(),questions:[{...hello().questions[0],request:quote('Hello!','assistant_0')} ]})],
 ['invented quote',()=>({...hello(),questions:[{...hello().questions[0],request:quote('I selected a product')} ]})],
 ['duplicate part',()=>({...hello(),questions:[hello().questions[0],hello().questions[0]]})],
 ['unsupported language',()=>({...hello(),locale:'fr'})],
 ['source authority',()=>({...hello(),questions:[{...hello().questions[0],source:'AutoCount'}]})],
 ['row authority',()=>({...hello(),questions:[{...hello().questions[0],row:103}]})],
 ['SQL authority',()=>({...hello(),sql:'SELECT private_customer_data'})],
 ['unasked task authority',()=>({...hello(),humanQuestions:['quotation']})],
 ['missing product reference',()=>({...hello(),questions:[{id:'p1',kind:'inventory',request:quote('Hello!')}]})],
 ['missing recommendation search',()=>({...hello(),questions:[{id:'p1',kind:'recommendation',request:quote('Hello!')}]})],
 ['irrelevant ingredient scope',()=>({...hello(),questions:[{...hello().questions[0],ingredientsScope:'full_inci'}]})],
] as const)('rejects %s in model-owned request metadata',(_name,make)=>{
 expect(()=>parseBusinessRequestFrame(make(),customers)).toThrow();
});

it('retains a current-product reference for the application to resolve, without claiming it exists',()=>{
 const frame={schemaVersion:1,locale:'en',questions:[{id:'p1',kind:'usage',request:quote('How do I use it?'),product:{kind:'current'}}]};
 expect(parseBusinessRequestFrame(frame,[{id:'current',text:'How do I use it?'}]).questions[0]!.product).toEqual({kind:'current'});
});

it('retains literal customer requirements while leaving semantic write approval to its own stage',()=>{
 const frame={...hello(),requirements:[{key:'capacity',value:'150ml',quote:quote('150ml','recent_1')}]};
 expect(parseBusinessRequestFrame(frame,[...customers,{id:'recent_1',text:'容量改为150ml'}]).requirements[0]!.value).toBe('150ml');
 expect(()=>parseBusinessRequestFrame({...frame,requirements:[{...frame.requirements[0],value:'100ml'}]},[...customers,{id:'recent_1',text:'容量改为150ml'}])).toThrow();
});

it('rejects duplicate requirement keys and field values beyond the existing project limits',()=>{
 const requirement={key:'capacity',value:'150ml',quote:quote('150ml','recent_1')};
 expect(()=>parseBusinessRequestFrame({...hello(),requirements:[requirement,requirement]},[...customers,{id:'recent_1',text:'150ml'}])).toThrow();
 const long='x'.repeat(161);
 expect(()=>parseBusinessRequestFrame({...hello(),requirements:[{key:'capacity',value:long,quote:quote(long,'recent_1')}]},[...customers,{id:'recent_1',text:long}])).toThrow();
});

it('allows a sourced removal request without granting replacement or mutation permission',()=>{
 const frame={...hello(),requirements:[{key:'packaging',value:null,quote:quote('不要泵瓶','recent_1')}]};
 const parsed=parseBusinessRequestFrame(frame,[...customers,{id:'recent_1',text:'不要泵瓶'}]);
 expect(parsed.requirements[0]!.value).toBeNull();expect(parsed).not.toHaveProperty('replaceProject');
});
