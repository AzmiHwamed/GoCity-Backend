import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  UploadedFile,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiConsumes,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { ResponseTitle } from '../../common/response/api-response';
import { CurrentUser, Roles } from '../auth/decorators';
import { UserRole } from '../users/entities/user.entity';
import {
  CreateOrganizationProgramDto,
  AdminPublishProgramDto,
  SetProgramCoverDto,
  UpdateOrganizationProgramDto,
  JoinOrganizationProgramDto,
  CreateOrganizationProgramMessageDto,
  MyProgramsQueryDto,
  ProgramChatQueryDto,
  MarkProgramChatReadDto,
} from './dto/organization-program.dto';
import { OrganizationProgram } from './entities/organization-program.entity';
import { OrganizationsService } from './organizations.service';
import { ProgramChatService } from './chat/program-chat.service';

@ApiTags('Organization programs')
@ApiBearerAuth()
@Controller('organizations')
export class OrganizationsController {
  constructor(private readonly organizations: OrganizationsService) {}

  @Get('programs')
  @Roles(UserRole.ORGANIZATION)
  @ApiOperation({ summary: 'List this organization’s programs' })
  mine(@CurrentUser('id') id: number) {
    return this.organizations.findMine(id);
  }

  @Get('analytics')
  @Roles(UserRole.ORGANIZATION)
  @ApiOperation({ summary: 'Get program and adoption analytics for this organization' })
  analytics(@CurrentUser('id') id: number) {
    return this.organizations.analytics(id);
  }

  @Get('programs/:id/participants')
  @Roles(UserRole.ORGANIZATION)
  @ApiOperation({ summary: 'Travellers participating in one of this organization’s programs' })
  participants(@Param('id', ParseIntPipe) programId: number, @CurrentUser('id') id: number) {
    return this.organizations.participants(programId, id);
  }

  @Post('programs')
  @Roles(UserRole.ORGANIZATION)
  @ApiCreatedResponse({ type: OrganizationProgram })
  @ResponseTitle('Program created')
  create(@CurrentUser('id') id: number, @Body() dto: CreateOrganizationProgramDto) {
    return this.organizations.create(id, dto);
  }

  @Post('programs/:id/images')
  @Roles(UserRole.ORGANIZATION)
  @UseInterceptors(FilesInterceptor('images', 10))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Add images to an organization program' })
  addImages(
    @Param('id', ParseIntPipe) programId: number,
    @CurrentUser('id') organizationId: number,
    @UploadedFiles() images?: Express.Multer.File[],
  ) {
    return this.organizations.addProgramImages(programId, organizationId, images ?? []);
  }

  @Delete('programs/:id/images/:imageId')
  @Roles(UserRole.ORGANIZATION)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Remove one image from an organization program' })
  @ResponseTitle('Image removed')
  removeImage(
    @Param('id', ParseIntPipe) programId: number,
    @Param('imageId', ParseIntPipe) imageId: number,
    @CurrentUser('id') organizationId: number,
  ) {
    return this.organizations.removeProgramImage(programId, organizationId, imageId);
  }

  @Patch('programs/:id/cover')
  @Roles(UserRole.ORGANIZATION)
  @ApiOperation({ summary: 'Choose which program image is shown first' })
  @ResponseTitle('Cover image updated')
  setCover(
    @Param('id', ParseIntPipe) programId: number,
    @CurrentUser('id') organizationId: number,
    @Body() dto: SetProgramCoverDto,
  ) {
    return this.organizations.setProgramCover(programId, organizationId, dto.imageId);
  }

  @Patch('programs/:id')
  @Roles(UserRole.ORGANIZATION)
  @ApiOkResponse({ type: OrganizationProgram })
  @ResponseTitle('Program updated')
  update(
    @Param('id', ParseIntPipe) programId: number,
    @CurrentUser('id') id: number,
    @Body() dto: UpdateOrganizationProgramDto,
  ) {
    return this.organizations.update(programId, id, dto);
  }

  @Delete('programs/:id')
  @Roles(UserRole.ORGANIZATION)
  @HttpCode(HttpStatus.OK)
  @ResponseTitle('Program deleted')
  remove(@Param('id', ParseIntPipe) programId: number, @CurrentUser('id') id: number) {
    return this.organizations.remove(programId, id);
  }
}

@ApiTags('Organization programs')
@ApiBearerAuth()
@Controller('admin/programs')
export class AdminProgramsController {
  constructor(private readonly organizations: OrganizationsService) {}

  @Get()
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'All organization programs, drafts included (admin)' })
  list() {
    return this.organizations.adminPrograms();
  }

  @Patch(':id/publish')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Publish or unpublish any program (admin moderation)' })
  @ResponseTitle('Program updated')
  setPublished(@Param('id', ParseIntPipe) id: number, @Body() dto: AdminPublishProgramDto) {
    return this.organizations.adminSetPublished(id, dto.isPublished);
  }

  @Delete(':id')
  @Roles(UserRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete any program and its photos (admin moderation)' })
  @ResponseTitle('Program deleted')
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.organizations.adminRemove(id);
  }
}

@ApiTags('Organizations')
@ApiBearerAuth()
@Controller('organization-profiles')
export class OrganizationProfilesController {
  constructor(private readonly organizations: OrganizationsService) {}
  @Get() browse() {
    return this.organizations.browseOrganizations();
  }
  @Get(':id') profile(@Param('id', ParseIntPipe) id: number) {
    return this.organizations.organizationProfile(id);
  }
}

@ApiTags('Organization programs')
@ApiBearerAuth()
@Controller('programs')
export class PublicProgramsController {
  constructor(
    private readonly organizations: OrganizationsService,
    private readonly chat: ProgramChatService,
  ) {}
  @Get()
  @ApiOperation({ summary: 'Browse published organization programs, with participant counts' })
  published(@CurrentUser('id') userId?: number) {
    return this.organizations.findPublished(userId);
  }
  @Get(':id')
  @ApiOkResponse({ type: OrganizationProgram })
  one(@Param('id', ParseIntPipe) id: number, @CurrentUser('id') userId?: number) {
    return this.organizations.findOne(id, userId);
  }

  @Post(':id/join')
  @ApiOperation({
    summary: 'Participate in a program (programs are joined, not copied into a trip)',
  })
  @ApiCreatedResponse({ type: Object })
  @ResponseTitle('You joined this program')
  join(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser('id') userId: number,
    @Body() dto: JoinOrganizationProgramDto,
  ) {
    return this.organizations.join(id, userId, dto.payment, dto.accommodationIds);
  }

  @Post(':id/leave')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Stop participating in a program' })
  @ResponseTitle('You left this program')
  leave(@Param('id', ParseIntPipe) id: number, @CurrentUser('id') userId: number) {
    return this.organizations.leave(id, userId);
  }

  @Get(':id/participant')
  @ApiOperation({
    summary: 'Participant-only departure instructions, documents, receipt and route stops',
  })
  participant(@Param('id', ParseIntPipe) id: number, @CurrentUser('id') userId: number) {
    return this.organizations.participantView(id, userId);
  }

  @Get(':id/chat')
  @ApiOperation({ summary: 'Group chat messages, newest last; pass before=<id> for older ones' })
  messages(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser('id') userId: number,
    @Query() query: ProgramChatQueryDto,
  ) {
    return this.chat.list(id, userId, query.before, query.limit);
  }

  @Post(':id/chat')
  @UseInterceptors(FileInterceptor('image'))
  @ApiConsumes('application/json', 'multipart/form-data')
  @ApiOperation({ summary: 'Send a group chat message (text, an optional photo, or both)' })
  @ResponseTitle('Message sent')
  postChat(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser('id') userId: number,
    @Body() dto: CreateOrganizationProgramMessageDto,
    @UploadedFile() image?: Express.Multer.File,
  ) {
    return this.chat.send(id, userId, dto.content, image);
  }

  @Delete(':id/chat/:messageId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete my message (the organizer can delete any message)' })
  @ResponseTitle('Message deleted')
  deleteChat(
    @Param('id', ParseIntPipe) id: number,
    @Param('messageId', ParseIntPipe) messageId: number,
    @CurrentUser('id') userId: number,
  ) {
    return this.chat.remove(id, userId, messageId);
  }

  @Get(':id/chat/read')
  @ApiOperation({ summary: 'My unread message count in this group chat' })
  chatReadState(@Param('id', ParseIntPipe) id: number, @CurrentUser('id') userId: number) {
    return this.chat.readState(id, userId);
  }

  @Post(':id/chat/read')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark the group chat read (up to a message, or everything)' })
  markChatRead(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser('id') userId: number,
    @Body() dto: MarkProgramChatReadDto,
  ) {
    return this.chat.markRead(id, userId, dto.messageId);
  }
}

@ApiTags('Organization programs')
@ApiBearerAuth()
@Controller('users/me/programs')
export class MyProgramsController {
  constructor(private readonly organizations: OrganizationsService) {}
  @Get()
  @ApiOperation({
    summary: 'Programs I participate in',
    description: 'when=upcoming (default) or past, paged.',
  })
  @ResponseTitle('My programs fetched')
  mine(@CurrentUser('id') userId: number, @Query() query: MyProgramsQueryDto) {
    return this.organizations.myPrograms(userId, query);
  }
}
