const { GoogleGenerativeAI } = require('@google/generative-ai');

async function testGemini() {
  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey) {
    console.error('No API key provided.');
    return;
  }

  const genAI = new GoogleGenerativeAI(apiKey);
  const model = genAI.getGenerativeModel({ model: 'gemini-2.5-flash' });

  try {
    const result = await model.generateContent('Say hello world');
    console.log(result, "---------result from gemini--------------");
    console.log('Success:', result.response.text());
  } catch (error) {
    console.error('Error calling Gemini API:', error.message || error);
    if (error.status) console.error('Status:', error.status);
    if (error.details) console.error('Details:', error.details);
  }
}

testGemini();
