import {describe,it,expect} from 'vitest';
import {classifyCatalogueProductType as classify,compareCatalogueProductType as compare} from '../packages/product-knowledge/src/catalogue-product-type.js';
const sampleRows=[
  {row:17,publicName:'Fictional Cloud Cream Mask',facts:{benefits:'这款面膜提供柔润的保湿体验。'},type:'cream_mask'},
  {row:18,publicName:'Fictional Hilltop Moisturizer',facts:{benefits:'帮助维持皮肤的水润感。'},type:'moisturiser'},
  {row:19,publicName:'Fictional Bright Day Moisturiser',facts:{benefits:'保湿霜提供舒适的使用感。'},type:'moisturiser'},
] as const;

describe('source-grounded catalogue product type',()=>{
  it.each(sampleRows)('uses the explicitly approved format for sample row $row',document=>{
    expect(classify(document)).toMatchObject({type:document.type});
    expect(classify(document).evidence.length).toBeGreaterThan(0);
  });
  it('does not recommend the sample mask as a moisturiser because its mask benefits include hydration',()=>{
    expect(compare(sampleRows[0],'moisturiser')).toMatchObject({type:'cream_mask',status:'mismatch'});
    expect(compare(sampleRows[0],'cream_mask')).toMatchObject({status:'match'});
  });
  it.each(sampleRows.slice(1))('allows the approved moisturiser type of row $row without asserting safety or daily use',document=>{
    expect(compare(document,'moisturiser')).toMatchObject({status:'match'});
  });
  it.each([
    ['Fictional Facial Cleanser','cleanser'],['Fictional Cleansing Milk','cleanser'],['Fictional Toner','toner'],
    ['Fictional Serum','serum'],['Fictional Sunscreen SPF50','sunscreen'],['Fictional Moisturising Facial Cream','moisturiser'],
  ])('recognizes explicit public name %s', (publicName,type)=>{
    expect(classify({publicName,facts:{}})).toMatchObject({type});
  });
  it.each([
    ['保湿面霜，帮助维持柔润肤感。','moisturiser'],['乳霜面膜，主打保湿。','cream_mask'],
    ['温和洁面，清除污垢。','cleanser'],['爽肤水，调理肤感。','toner'],['精华液，改善肤色外观。','serum'],
    ['防晒乳，提供防晒保护。','sunscreen'],
  ])('can use an explicitly named product type in approved benefits: %s',(benefits,type)=>{
    expect(classify({publicName:'Fictional Product',facts:{benefits}})).toMatchObject({type,
      evidence:[{field:'benefits',text:benefits,matchedType:type}]});
  });
  it.each([
    ['Fictional Hydrating Complex','主打保湿和柔润肤感。'],['Fictional Cream','Helps skin retain moisture.'],
    ['Fictional Evening Modeling Mask','调成糊状后作为面膜使用。'],
    ['Fictional Ripple Mask','让肌肤感到柔润的面膜。'],
  ])('keeps unsupported formats unknown: %s',(publicName,benefits)=>{
    expect(classify({publicName,facts:{benefits}})).toMatchObject({type:'unknown'});
    expect(compare({publicName,facts:{benefits}},'moisturiser')).toMatchObject({status:'unknown'});
  });
  it('keeps a moisturising cream mask a mask rather than treating the adjective as another format',()=>{
    expect(classify({publicName:'Fictional Moisturising Cream Mask',facts:{benefits:'乳霜面膜，主打保湿。'}})).toMatchObject({type:'cream_mask'});
  });
  it('returns unknown when two approved fields explicitly disagree',()=>{
    const result=classify({publicName:'Fictional Toner',facts:{benefits:'保湿面霜，主打滋润。'}});
    expect(result.type).toBe('unknown');
    expect(result.evidence.map((entry:{matchedType:string})=>entry.matchedType)).toEqual(['toner','moisturiser']);
  });
  it('does not use an instruction mentioning other products as this product type',()=>{
    expect(classify({publicName:'Fictional Moisturizer',facts:{usage:'Apply after toner and before sunscreen.'}})).toMatchObject({type:'moisturiser'});
    expect(classify({publicName:'Fictional Product',facts:{usage:'洁面后使用，再涂防晒乳。'}})).toMatchObject({type:'unknown'});
  });
  it('accepts only explicit self-use declarations from usage and detects conflicts',()=>{
    expect(classify({publicName:'Fictional Product',facts:{usage:'Use as a toner before applying serum.'}})).toMatchObject({type:'toner'});
    expect(classify({publicName:'Fictional Product',facts:{usage:'本品可作为保湿面霜使用。'}})).toMatchObject({type:'moisturiser'});
    expect(classify({publicName:'Fictional Cream Mask',facts:{usage:'Use as a moisturiser.'}})).toMatchObject({type:'unknown'});
  });
  it('does not turn negation or comparisons in benefits into a product declaration',()=>{
    expect(classify({publicName:'Fictional Product',facts:{benefits:'Not a moisturiser.'}})).toMatchObject({type:'unknown'});
    expect(classify({publicName:'Fictional Product',facts:{benefits:'Feels like a serum.'}})).toMatchObject({type:'unknown'});
  });
  it('keeps an explicit negative declaration conflicting with a named format unknown',()=>{
    expect(classify({publicName:'Fictional Moisturizer',facts:{benefits:'This is not a moisturiser.'}})).toMatchObject({type:'unknown'});
  });
  it('ignores fields outside the permitted public name, benefits and usage sources',()=>{
    const source={publicName:'Fictional Product',facts:{ingredients:'Public ingredient name Serum Extract'},category:'moisturiser'};
    expect(classify(source)).toEqual({type:'unknown',evidence:[]});
  });
  it('keeps an unknown requested type available for clarification',()=>{
    expect(compare(sampleRows[1],'unknown')).toMatchObject({type:'moisturiser',status:'unknown'});
  });
});
