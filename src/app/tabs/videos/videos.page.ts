import {
  afterNextRender,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  Injector,
  OnInit,
  signal,
  viewChild,
  viewChildren,
} from "@angular/core";
import { ActressService } from "../../services/actress.service";
import { AuthService } from "../../services/auth.service";
import { ActressName, Category, CollectionResponse, Profile, Video } from "../../models/actress";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { finalize, lastValueFrom, map } from "rxjs";
import { environment } from "../../../environments/environment";
import { VideoPlayerComponent } from "../../shared/video-player/video-player.component";
import { FormBuilder, FormGroup } from "@angular/forms";
import { UserRole } from "../../models/actress";
import { StoreService } from "../../services/store.service";
import { AlertController } from "@ionic/angular/lazy";
import { NgxIndexedDBService } from "ngx-indexed-db";
import { ActressVideo } from "../../models/ActressVideo";
import { dateRangeValidator } from "../../validators/date-range.validator";

enum ModalEventEnum {
  SEARCH_FORM = "search_form",
  VIDEO_DETAIL = "video_detail",
}
@Component({
  selector: "app-videos",
  templateUrl: "./videos.page.html",
  styleUrls: ["./videos.page.scss"],
  standalone: false,
})
export class VideosPage implements OnInit {
  private readonly apiService = inject(ActressService);
  private readonly authService = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly fb = inject(FormBuilder);
  private readonly alertController = inject(AlertController);
  private dbService = inject(NgxIndexedDBService);
  private feed = viewChild<ElementRef<HTMLElement>>("feed");
  private injector = inject(Injector);

  videos = signal<Video[]>([]);
  protected readonly s3Url = environment.s3Url;
  protected readonly s3Root = environment.s3Root;
  private readonly storeService = inject(StoreService);
  protected page: number = 0;
  private canLoadVideos: boolean = true;
  private hasMore: boolean = true;
  videoIndex = signal<number | null>(0);
  private lastIndex = 0;
  private players = viewChildren(VideoPlayerComponent);
  videoSearchForm: FormGroup | null = null;
  profile = signal<Profile | null>(null);
  actressesName = signal<ActressName[]>([]);
  categories = signal<Category[]>([]);
  isModalOpen: boolean = false;
  readonly UserRole = UserRole;
  videoSearchParams: Record<string, string | boolean | string[] | number> = {};
  readonly ModalEventEnum = ModalEventEnum;
  modalEvent: ModalEventEnum | null = null;
  private readonly actressVideoId = "1";

  ngOnInit() {
    this.authService.user$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(async (data: Array<Profile | null>) => {
      if (data[0] !== null) {
        this.profile.set(data[0]);

        const alert = await this.alertController.create({
          header: "Voulez-vous recharger les videos que vous avez regardées précédemment?",
          buttons: [
            { text: "Non", role: "0" },
            { text: "OK", role: "1" },
          ],
        });
        await alert.present();
        const { role } = await alert.onDidDismiss();

        if (role === "1") {
          const result = await lastValueFrom(
            this.dbService.getByID<ActressVideo>(ActressVideo.tableName, this.actressVideoId),
          );
          if (result && result.userId === data[0].id) {
            this.videos.set(result.videos);
            this.videoIndex.set(result.videoIndex);
            this.videoSearchParams = result.filters;
            this.page = Number(result.filters["page"] ?? 0);

            this.videoSearchForm?.patchValue({
              title: result.filters["search[title]"] ?? null,
              actress: result.filters["search[actress.name]"] ?? null,
              categories: result.filters["categories[]"] ?? [],
              createdAt: result.filters["order[createdAt]"] ?? "desc",
              needJasmine: result.filters["needJasmine"] ?? null,
              afterAt: result.filters["createdAt[after]"] ?? null,
              beforeAt: String(result.filters["createdAt[before]"] ?? "").slice(0, 10) || null,
            });

            afterNextRender(
              () => {
                const section = this.feed()?.nativeElement;
                if (section) section.scrollTop = (this.videoIndex() ?? 0) * section.clientHeight;
              },
              { injector: this.injector },
            );
          } else {
            this.getVideos(this.videoSearchParams, "Chargement en cours...");
          }
        } else {
          this.getVideos(this.videoSearchParams, "Chargement en cours...");
        }

        this.getActressesName();
        if (this.profile()?.roles.includes(UserRole.ADMIN)) {
          this.getCategories();
        }
      }
    });

    this.videoSearchForm = this.fb.group(
      {
        title: [null as string | null],
        categories: [[] as string[]],
        actress: [null as string | null],
        createdAt: ["desc" as "asc" | "desc"],
        needJasmine: [null as boolean | null],
        afterAt: [null as string | null],
        beforeAt: [null as string | null],
      },
      { validators: dateRangeValidator },
    );
  }

  ionViewDidEnter(): void {
    this.videoIndex.set(this.lastIndex);
    this.players()
      .find((player) => player.index() === this.lastIndex)
      ?.play();
  }

  ionViewWillLeave(): void {
    this.lastIndex = this.videoIndex() ?? 0;
    const index = this.videoIndex();
    this.players()
      .find((player) => player.index() === index)
      ?.stop();
    this.videoIndex.set(null);
  }

  getActressesName() {
    this.apiService
      .getActressesName()
      .pipe(map((response: CollectionResponse<ActressName>) => response.member))
      .subscribe({
        next: (data: ActressName[]) => {
          this.actressesName.set(data);
        },
        error: () => {},
      });
  }

  getCategories() {
    this.apiService
      .getCategories()
      .pipe(map((response: CollectionResponse<Category>) => response.member))
      .subscribe({
        next: (data: Category[]) => {
          this.categories.set(data);
        },
        error: () => {},
      });
  }

  getVideos(params: Record<string, string | boolean | string[] | number> = {}, loaderMessage: string | null = null) {
    if (!this.canLoadVideos || !this.hasMore) return;

    const profile = this.authService.user$.getValue()[0];
    if (profile === null) return;

    this.canLoadVideos = false;

    if (loaderMessage !== null) this.storeService.loaderMessage$.next([loaderMessage]);

    this.apiService
      .getVideos(profile, { ...params, page: this.page + 1 })
      .pipe(map((response: CollectionResponse<Video>) => response.member))
      .pipe(
        finalize(() => {
          this.canLoadVideos = true;
          this.storeService.loaderMessage$.next([null]);
        }),
      )
      .subscribe({
        next: (data: Video[]) => {
          if (data.length === 0) {
            this.hasMore = false;
          } else {
            this.videos.update((videos) => [...videos, ...data]);
            this.page++;
            this.storeVideos(this.videos(), { ...params, page: this.page });
          }
        },
        error: () => {},
      });
  }

  async onScrollEnd(event: Event): Promise<void> {
    const section = event.target as HTMLElement;
    const index = Math.round(section.scrollTop / section.clientHeight);

    if (this.videos().length - index <= 3 && this.canLoadVideos && this.hasMore) {
      this.getVideos(this.videoSearchParams);
    }

    this.videoIndex.set(index);

    await this.storeVideos(this.videos(), { ...this.videoSearchParams, page: this.page });
  }

  toggleModal(isOpen: boolean, modalEvent: ModalEventEnum | null = null) {
    this.isModalOpen = isOpen;
    this.modalEvent = modalEvent;
  }

  sendSearchForm() {
    if (this.videoSearchForm?.invalid) return;

    const form = this.videoSearchForm?.value;
    const query: Record<string, string | boolean | string[] | number> = {};

    if (this.profile()?.roles.includes(UserRole.ADMIN) && form.needJasmine === true) {
      query["needJasmine"] = true;
    } else {
      if (form.title) query["search[title]"] = form.title;
      if (form.actress) query["search[actress.name]"] = form.actress;
      if (form.categories?.length) query["categories[]"] = form.categories;
      if (form.afterAt) query["createdAt[after]"] = form.afterAt.slice(0, 10);
      if (form.beforeAt) query["createdAt[before]"] = form.beforeAt.slice(0, 10) + " 23:59:59";
    }
    query["order[createdAt]"] = form.createdAt;

    if (this.canLoadVideos) {
      this.hasMore = true;
      this.videos.set([]);
      this.videoIndex.set(0);
      this.page = 0;
      this.videoSearchParams = { ...query, page: this.page };
      this.toggleModal(false);
      this.getVideos(this.videoSearchParams, "Chargement en cours...");
    }
  }

  private async storeVideos(videos: Video[], searchParams: Record<string, string | boolean | string[] | number>) {
    const profile = this.profile();
    if (!profile) return;

    const av = new ActressVideo();
    av.assignData({
      id: this.actressVideoId,
      videos: videos,
      videoIndex: this.videoIndex() ?? 0,
      filters: searchParams,
      userId: profile.id,
    });
    await lastValueFrom(this.dbService.update<ActressVideo>(ActressVideo.tableName, av));
  }

  goToVideo(step: 1 | -1) {
    const section = this.feed()?.nativeElement;
    const index = this.videoIndex();
    if (!section || index === null) return;

    const target = index + step;
    if (target < 0 || target >= this.videos().length) return;

    section.scrollTo({ top: target * section.clientHeight, behavior: "smooth" });
  }
}
