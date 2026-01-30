window.addEventListener('DOMContentLoaded', function () {
  var Vue = window.Vue;
  var URL = window.URL || window.webkitURL;
  var XMLHttpRequest = window.XMLHttpRequest;
  const {Compress} = window;

  Vue.component('VueCompareImage', window.vueCompareImage);

  new Vue({
    el: '#app',

    data: function () {
      var vm = this;

      return {
        options: {
          checkOrientation: true,
          retainExif: false,
          maxSize: 200,
          width: 0,
          height: 0,
          resize: 'none',
          quality: 0.8,
          mimeType: 'image/jpeg',
          success: function (result) {
            console.log('success Output: ', result);

            vm.outputURL = URL.createObjectURL(result);
            vm.output = result;
            vm.$refs.input.value = '';
          },
          error: function (err) {
            window.alert(err.message);
          },
        },
        inputURL: '',
        outputURL: '',
        input: {},
        output: {},
      };
    },

    filters: {
      prettySize: function (size) {
        var kilobyte = 1024;
        var megabyte = kilobyte * kilobyte;

        if (size > megabyte) {
          return (size / megabyte).toFixed(2) + ' MB';
        } else if (size > kilobyte) {
          return (size / kilobyte).toFixed(2) + ' KB';
        } else if (size >= 0) {
          return size + ' B';
        }

        return 'N/A';
      },
    },

    methods: {
      compress: function (file) {
        var vm = this;
        if (!file) {
          return;
        }

        console.log('Input: ', file);

        this.inputURL = URL.createObjectURL(file);
        this.input = file;
        const com = new Compress(file, this.options);
        com.press().then(result => {
          console.log('pres Output: ', result);

          vm.outputURL = URL?.createObjectURL(result);
          vm.output = result;
          vm.$refs.input.value = '';
        });
      },

      change: function (e) {
        this.compress(e.target.files ? e.target.files[0] : null);
      },

      dragover: function (e) {
        e.preventDefault();
      },

      drop: function (e) {
        e.preventDefault();
        this.compress(e.dataTransfer.files ? e.dataTransfer.files[0] : null);
      },
    },

    watch: {
      options: {
        deep: true,
        handler: function () {
          this.compress(this.input);
        },
      },
    },

    mounted: function () {
      if (!XMLHttpRequest) {
        return;
      }

      var vm = this;
      var xhr = new XMLHttpRequest();

      xhr.onload = function () {
        var blob = xhr.response;
        var date = new Date();

        blob.lastModified = date.getTime();
        blob.lastModifiedDate = date;
        blob.name = 'picture.jpg';
        vm.compress(blob);
      };
      xhr.open('GET', 'web/images/picture.jpg');
      xhr.responseType = 'blob';
      xhr.send();
    },
  });
});
