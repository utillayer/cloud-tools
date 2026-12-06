// Viewer request function. Runtime cloudfront-js-2.0.
// Maps directory URLs to the prerendered index.html files in S3:
// 1. A path ending in "/" gets "index.html" appended: /about/ -> /about/index.html.
// 2. A path with no file extension and no trailing slash gets a 301 to the same
//    path plus "/", keeping the query string: /about?x=1 -> /about/?x=1.
// Anything else (files like /assets/app-1a2b.js or /404.html) passes through.

function queryString(qs) {
  var parts = [];
  for (var key in qs) {
    var item = qs[key];
    if (item.multiValue) {
      for (var i = 0; i < item.multiValue.length; i++) {
        parts.push(key + '=' + item.multiValue[i].value);
      }
    } else if (item.value === '') {
      parts.push(key);
    } else {
      parts.push(key + '=' + item.value);
    }
  }
  return parts.length ? '?' + parts.join('&') : '';
}

function handler(event) {
  var request = event.request;
  var uri = request.uri;

  if (uri.charAt(uri.length - 1) === '/') {
    request.uri = uri + 'index.html';
    return request;
  }

  var last = uri.substring(uri.lastIndexOf('/') + 1);
  if (last.indexOf('.') === -1) {
    return {
      statusCode: 301,
      statusDescription: 'Moved Permanently',
      headers: {
        location: { value: uri + '/' + queryString(request.querystring) },
        'cache-control': { value: 'public, max-age=3600' }
      }
    };
  }

  return request;
}
