const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('src/features/material-appearance.js', 'utf8');
function evaluate(expression) {
  return vm.runInNewContext(source + '\n' + expression);
}
test('material types receive appropriate default icons and colours', () => {
  assert.equal(evaluate("materialAppearance({type:'water'}).key"), 'drop');
  assert.equal(evaluate("materialAppearance({type:'metal'}).key"), 'ingot');
  assert.equal(evaluate("materialAppearance({type:'wax'}).key"), 'flame');
});
test('custom appearance is preserved and invalid input is rejected', () => {
  assert.equal(evaluate("materialAppearance({type:'metal',iconKey:'ring',iconColor:'#123abc'}).key"), 'ring');
  assert.equal(evaluate("materialAppearance({type:'metal',iconKey:'ring',iconColor:'#123abc'}).color"), '#123abc');
  assert.equal(evaluate("materialAppearance({type:'water',iconKey:'__proto__',iconColor:'red;display:none'}).key"), 'drop');
  assert.equal(evaluate("materialAppearance({type:'water',iconColor:'red;display:none'}).color"), '#5b8fe8');
});
test('icon markup uses a known SVG and colour', () => {
  const markup = evaluate("materialIconMarkup({type:'water'})");
  assert.match(markup, /<svg/);
  assert.match(markup, /#5b8fe8/);
});
