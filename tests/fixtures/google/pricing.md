<!-- The model names, prices and dates of https://aistudio.google.com/docs/pricing.md as of 2026-12-30, without most of its prose. -->

# Gemini Developer API pricing

## Gemini Helium {#gemini-helium}

*[`gemini-helium`](/docs/models/gemini-helium)*

[Try it in Google AI Studio](https://aistudio.google.com/prompts/new_chat?model=gemini-helium)

Standard

<table>
<thead>
<tr>
<th>

Feature

</th>
<th>

Free Tier

</th>
<th>

Paid Tier, per 1M tokens in USD

</th>
</tr>
</thead>
<tbody>
<tr>
<th>

Input price

</th>
<th>

Free of charge

</th>
<th>

$1.50

</th>
</tr>
<tr>
<td>

Output price (including thinking tokens)

</td>
<td>

Free of charge

</td>
<td>

$7.50

</td>
</tr>
<tr>
<td>

Context caching price

</td>
<td>

Free of charge

</td>
<td>

$0.075   
Implicit caching only (explicit caching is not supported).

</td>
</tr>
<tr>
<td>

Grounding with Google Search*

</td>
<td>

Not available

</td>
<td>

5,000 free search requests per month (shared across all Gemini 3 and newer models),
then $14 per 1,000 requests (subject to a [daily cap](/docs/pricing#pricing-for-tools) of 1,500 requests per day).

</td>
</tr>
<tr>
<td>

Grounding with Google Maps

</td>
<td>

Not available

</td>
<td>

5,000 requests per month (free, shared across all Gemini 3 and newer models), then $14 / 1,000
search queries.

</td>
</tr>
<tr>
<td>

Used to improve our products

</td>
<td>

[Yes](/docs/terms)

</td>
<td>

[No](/docs/terms)

</td>
</tr>
</tbody>
</table>

* A customer-submitted request to Gemini may result in one or
more queries to Google Search. You will be charged for each individual search
query performed.

Batch

<table>
<thead>
<tr>
<th>

Feature

</th>
<th>

Free Tier

</th>
<th>

Paid Tier, per 1M tokens in USD

</th>
</tr>
</thead>
<tbody>
<tr>
<th>

Input price

</th>
<th>

Not available

</th>
<th>

$0.75

</th>
</tr>
<tr>
<td>

Output price (including thinking tokens)

</td>
<td>

Not available

</td>
<td>

$3.75

</td>
</tr>
<tr>
<td>

Context caching price

</td>
<td>

Not available

</td>
<td>

$0.0375   
Implicit caching only (explicit caching is not supported).

</td>
</tr>
<tr>
<td>

Used to improve our products

</td>
<td>

[Yes](/docs/terms)

</td>
<td>

[No](/docs/terms)

</td>
</tr>
</tbody>
</table>

## Gemini Nano Banana 3 🍌 {#gemini-nano-banana-3}

*[`gemini-nano-banana-3`](/docs/models/gemini-nano-banana-3)*

[Try it in Google AI Studio](https://aistudio.google.com/prompts/new_chat?model=gemini-nano-banana-3)

Standard

<table>
<thead>
<tr>
<th>

Feature

</th>
<th>

Free Tier

</th>
<th>

Paid Tier, per 1M tokens in USD

</th>
</tr>
</thead>
<tbody>
<tr>
<th>

Input price

</th>
<th>

Not available

</th>
<th>

$1.50 (text/image/video)

</th>
</tr>
<tr>
<td>

Output price

</td>
<td>

Not available

</td>
<td>

$7.50 (text and thinking)    
$30.00 (images)    
Equivalent to $0.0336 per 1K image,    
$0.0504 per 2K image,    
$0.113 per 4K image,    
and $0.3402 per 8K image.

</td>
</tr>
<tr>
<td>

Grounding with Google Web and Image Search**

</td>
<td>

Not available

</td>
<td>

5,000 free search requests per month (shared across all Gemini 3 and newer models),
then $14 per 1,000 requests for text and image-based grounding (subject to a [daily cap](/docs/pricing#pricing-for-tools) of 1,500 requests per day).

</td>
</tr>
<tr>
<td>

Used to improve our products

</td>
<td>

[Yes](/docs/terms)

</td>
<td>

[No](/docs/terms)

</td>
</tr>
</tbody>
</table>

Batch

<table>
<thead>
<tr>
<th>

Feature

</th>
<th>

Free Tier

</th>
<th>

Paid Tier, per 1M tokens in USD

</th>
</tr>
</thead>
<tbody>
<tr>
<th>

Input price

</th>
<th>

Not available

</th>
<th>

$0.75 (text/image/video)

</th>
</tr>
<tr>
<td>

Output price

</td>
<td>

Not available

</td>
<td>

$3.75 (text and thinking)    
$15.00 (images)    
Equivalent to $0.0168 per 1K image,    
$0.0252 per 2K image,    
$0.0567 per 4K image,    
and $0.1701 per 8K image.

</td>
</tr>
<tr>
<td>

Used to improve our products

</td>
<td>

[Yes](/docs/terms)

</td>
<td>

[No](/docs/terms)

</td>
</tr>
</tbody>
</table>

* Image output is priced at $30 per 1,000,000 tokens
(Standard) and $15 per 1,000,000 tokens (Batch). Output images at 1K
(1024x1024px) consume 1,120 tokens ($0.0336 per image for Standard, $0.0168 for
Batch). Output images at 2K (2048x2048px) consume 1,680 tokens ($0.0504 per
image for Standard, $0.0252 for Batch). Output images at 4K (4096x4096px)
consume 3,780 tokens ($0.113 per image for Standard, $0.0567 for Batch). Output
images at 8K (8192x8192px) consume 11,340 tokens ($0.3402 per image for
Standard, $0.1701 for Batch). Layered SVG outputs (`svg_layering` /
`SVG_LAYERING`) share the standard text ($7.50 / 1M Standard, $3.75 / 1M Batch)
and image ($30.00 / 1M Standard, $15.00 / 1M Batch) output token rates rather
than a separate pricing tier.

** A customer-submitted request to Gemini may result in one
or more queries to Google Search. You will be charged for each individual search
query performed. Retrieved context (text or images) provided by Grounding with
Google Search is not charged as input tokens.

## Gemini Nano Banana 2.1 🍌 {#gemini-nano-banana-2.1}

*[`gemini-nano-banana-2.1`](/docs/models/gemini-nano-banana-2.1)*

[Try it in Google AI Studio](https://aistudio.google.com/prompts/new_chat?model=gemini-nano-banana-2.1)

Standard

<table>
<thead>
<tr>
<th>

Feature

</th>
<th>

Free Tier

</th>
<th>

Paid Tier, per 1M tokens in USD

</th>
</tr>
</thead>
<tbody>
<tr>
<th>

Input price

</th>
<th>

Not available

</th>
<th>

$1.50 (text/image/video)

</th>
</tr>
<tr>
<td>

Output price

</td>
<td>

Not available

</td>
<td>

$7.50 (text and thinking)    
$30.00 (images)    
Equivalent to $0.0336 per 1K image,    
$0.0504 per 2K image,    
and $0.113 per 4K image*.

</td>
</tr>
<tr>
<td>

Grounding with Google Web and Image Search**

</td>
<td>

Not available

</td>
<td>

5,000 free search requests per month (shared across all Gemini 3 and newer models),
then $14 per 1,000 requests for text and image-based grounding (subject to a [daily cap](/docs/pricing#pricing-for-tools) of 1,500 requests per day).

</td>
</tr>
<tr>
<td>

Used to improve our products

</td>
<td>

[Yes](/docs/terms)

</td>
<td>

[No](/docs/terms)

</td>
</tr>
</tbody>
</table>

Batch

<table>
<thead>
<tr>
<th>

Feature

</th>
<th>

Free Tier

</th>
<th>

Paid Tier, per 1M tokens in USD

</th>
</tr>
</thead>
<tbody>
<tr>
<th>

Input price

</th>
<th>

Not available

</th>
<th>

$0.75 (text/image/video)

</th>
</tr>
<tr>
<td>

Output price

</td>
<td>

Not available

</td>
<td>

$3.75 (text and thinking)    
$15.00 (images)    
Equivalent to $0.0168 per 1K image,    
$0.0252 per 2K image,    
and $0.0567 per 4K image*.

</td>
</tr>
<tr>
<td>

Used to improve our products

</td>
<td>

[Yes](/docs/terms)

</td>
<td>

[No](/docs/terms)

</td>
</tr>
</tbody>
</table>

* Image output is priced at $30 per 1,000,000 tokens
(Standard) and $15 per 1,000,000 tokens (Batch). Output images at 1K
(1024x1024px) consume 1120 tokens and are equivalent to $0.0336 per image.
Output images at 2K (2048x2048px) consume 1680 tokens and are equivalent to
$0.0504 per image. Output images at 4K (4096x4096px) consume 3780 tokens and are
equivalent to $0.113 per image.

** A customer-submitted request to Gemini may result in one
or more queries to Google Search. You will be charged for each individual search
query performed. Retrieved context (text or images) provided by Grounding with
Google Search is not charged as input tokens.

## Gemini 3.1 Flash Image (Nano Banana 2) 🍌 {#gemini-3.1-flash-image}

*[`gemini-3.1-flash-image`](/docs/models/gemini-3.1-flash-image)*

[Try it in Google AI Studio](https://aistudio.google.com/prompts/new_chat?model=gemini-3.1-flash-image)

Standard

<table>
<thead>
<tr>
<th>

Feature

</th>
<th>

Free Tier

</th>
<th>

Paid Tier, per 1M tokens in USD

</th>
</tr>
</thead>
<tbody>
<tr>
<th>

Input price

</th>
<th>

Not available

</th>
<th>

$0.50 (text/image)

</th>
</tr>
<tr>
<td>

Output price

</td>
<td>

Not available

</td>
<td>

$3 (text and thinking)    
$60.00 (images)    
Equivalent to $0.045 per 0.5K image    
$0.067 per 1K image,    
$0.101 per 2K image,    
and $0.151 per 4K image.

</td>
</tr>
<tr>
<td>

Grounding with Google Web and Image Search**

</td>
<td>

Not available***

</td>
<td>

5,000 free search requests per month (shared across all Gemini 3 and newer models),
then $14 per 1,000 requests for text and image-based grounding (subject to a [daily cap](/docs/pricing#pricing-for-tools) of 1,500 requests per day).

</td>
</tr>
<tr>
<td>

Used to improve our products

</td>
<td>

[Yes](/docs/terms)

</td>
<td>

[No](/docs/terms)

</td>
</tr>
</tbody>
</table>

* Image output is priced at $60 per 1,000,000 tokens. Output
images at 0.5K (512px) consume 747 tokens and are equivalent to $0.045 per
image. Output images at 1K (1024x1024px) consume 1120 tokens and are equivalent
to $0.067 per image. Output images at 2K (2048x2048px) consume 1680 tokens and
are equivalent to $0.101 per image. Output images at 4K (4096x4096px) consume
2520 tokens and are equivalent to $0.151 per image.

** A customer-submitted request to Gemini may result in one
or more queries to Google Search. You will be charged for each individual search
query performed. Retrieved context (text or images) provided by Grounding with
Google Search is not charged as input tokens.

*** Can be tested in Google AI Studio.

## Gemini 3.1 Flash Lite Image (Nano Banana 2 Lite) 🍌 {#gemini-3.1-flash-lite-image}

*[`gemini-3.1-flash-lite-image`](/docs/models/gemini-3.1-flash-lite-image)*

[Try it in Google AI Studio](https://aistudio.google.com/prompts/new_chat?model=gemini-3.1-flash-lite-image)

Standard

<table>
<thead>
<tr>
<th>

Feature

</th>
<th>

Free Tier

</th>
<th>

Paid Tier, per 1M tokens in USD

</th>
</tr>
</thead>
<tbody>
<tr>
<th>

Input price

</th>
<th>

Not available

</th>
<th>

$0.25 (text/image/video)

</th>
</tr>
<tr>
<td>

Output price

</td>
<td>

Not available

</td>
<td>

$1.50 (text and thinking)    
$30.00 (images)    
Equivalent to $0.0336 per 1K resolution image*

</td>
</tr>
<tr>
<td>

Used to improve our products

</td>
<td>

[Yes](/docs/terms)

</td>
<td>

[No](/docs/terms)

</td>
</tr>
</tbody>
</table>

Batch

<table>
<thead>
<tr>
<th>

Feature

</th>
<th>

Free Tier

</th>
<th>

Paid Tier, per 1M tokens in USD

</th>
</tr>
</thead>
<tbody>
<tr>
<th>

Input price

</th>
<th>

Not available

</th>
<th>

$0.125 (text/image/video)

</th>
</tr>
<tr>
<td>

Output price

</td>
<td>

Not available

</td>
<td>

$0.75 (text and thinking)    
$15.00 (images)    
Equivalent to $0.0168 per 1K resolution image*

</td>
</tr>
<tr>
<td>

Used to improve our products

</td>
<td>

[Yes](/docs/terms)

</td>
<td>

[No](/docs/terms)

</td>
</tr>
</tbody>
</table>

* Image output is priced at $30 per 1,000,000 tokens. Output
images at 1K (1024x1024px) consume 1120 tokens and are equivalent to $0.0336 per
image.

## Gemini 3 Pro Image (Nano Banana Pro) 🍌 {#gemini-3-pro-image}

*[`gemini-3-pro-image`](/docs/models/gemini-3-pro-image)*

[Try it in Google AI Studio](https://aistudio.google.com/prompts/new_chat?model=gemini-3-pro-image)

Standard

<table>
<thead>
<tr>
<th>

Feature

</th>
<th>

Free Tier

</th>
<th>

Paid Tier, per 1M tokens in USD

</th>
</tr>
</thead>
<tbody>
<tr>
<th>

Input price

</th>
<th>

Not available

</th>
<th>

$2.00 (text/image),    
equivalent to $0.0011 per image*

</th>
</tr>
<tr>
<td>

Output price

</td>
<td>

Not available

</td>
<td>

$12.00 (text and thinking)    
$120.00 (images)    
Equivalent to $0.134 per 1K/2K image    
and $0.24 per 4K image

</td>
</tr>
<tr>
<td>

Grounding with Google Search***

</td>
<td>

Not available****

</td>
<td>

5,000 free search requests per month (shared across all Gemini 3 and newer models),
then $14 per 1,000 requests (subject to a [daily cap](/docs/pricing#pricing-for-tools) of 1,500 requests per day).

</td>
</tr>
<tr>
<td>

Used to improve our products

</td>
<td>

N/A

</td>
<td>

[No](/docs/terms)

</td>
</tr>
</tbody>
</table>

** Image output is priced at $120 per 1,000,000 tokens.
Output images from 1024x1024px (1K) and up to 2048x2048px (2K) consume 1120
tokens and are equivalent to $0.134 per image. Output images up to 4096x4096px
(4K) consume 2000 tokens and are equivalent to $0.24 per image.

*** A customer-submitted request to Gemini may result in one
or more queries to Google Search. You will be charged for each individual search
query performed.

**** Can be tested in Google AI Studio.

## Gemini 2.5 Flash Image (Nano Banana) 🍌 {#gemini-2.5-flash-image}

*[`gemini-2.5-flash-image`](/docs/models/gemini-2.5-flash-image)*

[Try it in Google AI Studio](https://aistudio.google.com?model=gemini-2.5-flash-image)

Standard

<table>
<thead>
<tr>
<th>

Feature

</th>
<th>

Free Tier

</th>
<th>

Paid Tier, per 1M tokens in USD

</th>
</tr>
</thead>
<tbody>
<tr>
<th>

Input price

</th>
<th>

Not available

</th>
<th>

$0.30 (text / image)

</th>
</tr>
<tr>
<td>

Output price

</td>
<td>

Not available

</td>
<td>

$0.039 per image*

</td>
</tr>
<tr>
<td>

Used to improve our products

</td>
<td>

[Yes](/docs/terms)

</td>
<td>

[No](/docs/terms)

</td>
</tr>
</tbody>
</table>

Batch

<table>
<thead>
<tr>
<th>

Feature

</th>
<th>

Free Tier

</th>
<th>

Paid Tier, per 1M tokens in USD

</th>
</tr>
</thead>
<tbody>
<tr>
<th>

Input price

</th>
<th>

Not available

</th>
<th>

$0.15 (text / image)

</th>
</tr>
<tr>
<td>

Output price

</td>
<td>

Not available

</td>
<td>

$0.0195 per image*

</td>
</tr>
<tr>
<td>

Used to improve our products

</td>
<td>

[Yes](/docs/terms)

</td>
<td>

[No](/docs/terms)

</td>
</tr>
</tbody>
</table>
