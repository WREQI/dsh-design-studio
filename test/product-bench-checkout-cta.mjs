import assert from 'node:assert/strict'
import test from 'node:test'
import { detectCheckoutCTA } from '../lib/product-bench/check.js'

test('reports the matching rule, label source, and opening-tag offset in screen order', () => {
  const html = '<p>🛒 Cart</p><BUTTON><span>Proceed to</span>&nbsp;<b>secure checkout</b> →</BUTTON>' +
    '<a href="/next">立即结算（3件）</a><input type=submit value="Place your order">' +
    '<div role="button" aria-label="Pay &#110;ow"><svg><title>Icon</title></svg></div>'
  assert.deepEqual(detectCheckoutCTA(html), {
    detected: true,
    evidence: [
      { rule: 'checkout', tag: 'button', source: 'text', label: 'Proceed to secure checkout →', offset: html.indexOf('<BUTTON') },
      { rule: 'checkout', tag: 'a', source: 'text', label: '立即结算（3件）', offset: html.indexOf('<a ') },
      { rule: 'place-order', tag: 'input', source: 'value', label: 'Place your order', offset: html.indexOf('<input') },
      { rule: 'pay', tag: 'div', source: 'aria-label', label: 'Pay now', offset: html.indexOf('<div') },
    ],
  })
})

test('does not infer a CTA from prose, identifiers, URLs, or unrelated control labels', () => {
  const html = `<h1>Checkout</h1><p>Place your order</p>
    <button id="checkout" class="pay-now" data-action="place-order">Continue</button>
    <a href="/checkout">View details</a><a>Checkout</a><span aria-label="Checkout"></span>
    <button>Review checkout options</button><button>Express checkout guide</button>
    <button>Add to cart</button><button type="reset">Checkout</button>
    <input type="text" value="Pay now"><button aria-label="Cancel">Pay now</button>`
  assert.deepEqual(detectCheckoutCTA(html), { detected: false, evidence: [] })
})

test('ignores inert markup, hidden or disabled controls, and other screen sources', () => {
  const html = `<!-- <button>Checkout</button> -->
    <script>let markup = '<button>Checkout</button>'</script>
    <style>.cart::after { content: '<button>Checkout</button>' }</style>
    <template><button>Checkout</button></template><noscript><button>Checkout</button></noscript>
    <iframe src="other.html"><button>Checkout</button></iframe>
    <section hidden><button>Checkout</button></section><div inert><button>Pay now</button></div>
    <button disabled>Checkout</button><button aria-disabled="true">Checkout</button>
    <div aria-hidden="true"><a href="#next">Checkout</a></div>
    <button style="color: white; display: none !important">Checkout</button>
    <fieldset disabled><input type="submit" value="Place order"></fieldset>
    <button><span hidden>Pay now</span>Continue</button>`
  assert.deepEqual(detectCheckoutCTA(html), { detected: false, evidence: [] })
})

test('returns no evidence for absent or non-string HTML', () => {
  for (const html of [undefined, null, '', { html: '<button>Checkout</button>' }]) {
    assert.deepEqual(detectCheckoutCTA(html), { detected: false, evidence: [] })
  }
})

test('recognizes exact Chinese payment labels and resolved static IDREF names', () => {
  const html = `<button>付款</button><button>支付</button>
    <button aria-labelledby="missing pay action pay" aria-label="Cancel">Continue</button>
    <span id="pay" hidden><b>Pay</b></span><span id="action">now</span>
    <button aria-labelledby="cancel" aria-label="Pay now">Pay now</button>
    <span id="cancel">Cancel<span hidden>Pay now</span></span>
    <button aria-labelledby="missing" aria-label="Pay now">Continue</button>`
  assert.deepEqual(detectCheckoutCTA(html).evidence.map(({ source, label }) => [source, label]), [
    ['text', '付款'], ['text', '支付'], ['aria-labelledby', 'Pay now'], ['aria-label', 'Pay now'],
  ])
})
