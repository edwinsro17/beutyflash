const path = require('path');

const babelPresetExpo = require.resolve('babel-preset-expo', {
  paths: [__dirname, path.join(__dirname, 'node_modules', 'expo')],
});

module.exports = function (api) {
  api.cache(true);
  return {
    presets: [
      [babelPresetExpo, { jsxImportSource: 'nativewind' }],
      'nativewind/babel',
    ],
  };
};
